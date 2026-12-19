// The KlauzMeet meeting engine.
//
// Everyone in a meeting connects directly to everyone else (WebRTC mesh).
// Trystero finds peers through public relays, encrypts the handshake with the
// passcode, and gives us signed shared state, so host powers (waiting room,
// mute, remove, polls…) can't be faked by other participants.

import { RateLimiter, cleanName, cleanText, looksLikeStaff, safetyCode, sdpFingerprint } from "../lib/guard";
import { getRelaySockets, joinRoom, roles, type RolesPluginApi, type Room, type TurnServerConfig, type UserIdentity } from "trystero";
import { getHostIdentity } from "./identity";
import {
  blackVideoTrack,
  getAudioContext,
  getCamera,
  getMic,
  makeLevelMeter,
  silentAudioTrack,
} from "./media";
import { getSettings, turnServers, pickColor } from "../lib/storage";
import { splitRoomId } from "../lib/ids";
import { planGallery, type GalleryPlan } from "../lib/gallery";

export const APP_ID = "klauz.meet/v1";

// ---------- shared types ----------

export type PeerProfile = {
  name: string;
  color: string;
  mic: boolean;
  cam: boolean;
  screen: boolean;
  hand: number; // 0 = down, otherwise time raised
  room: number; // -1 = main room, otherwise breakout index
  joinedAt: number;
};

export type HostSettings = {
  title: string;
  waitingRoom: boolean;
  locked: boolean;
  admitted: string[];
  allowChat: boolean;
  allowScreen: boolean;
  allowUnmute: boolean;
  spotlight: string[];
  captionsForAll: boolean;
  ended: boolean;
};

export type Breakouts = {
  open: boolean;
  rooms: string[];
  assign: Record<string, number>;
  selfSelect: boolean;
  endsAt: number; // 0 = no timer
  broadcast: { text: string; at: number } | null;
  voiceTo?: string | null; // host whose live voice goes to every room
};

export type SharedNotes = { text: string; by: string; name: string; at: number; hostsOnly?: boolean };

export type Poll = {
  id: string;
  question: string;
  options: string[];
  multi: boolean;
  quiz: boolean;
  correct: number[];
  status: "draft" | "open" | "closed";
  shared: boolean;
  anonymous: boolean;
};

export type Question = { id: string; text: string; ts: number; anon: boolean };
export type QaMeta = Record<string, { answered?: boolean; live?: boolean; answer?: string; dismissed?: boolean }>;

export type ChatMsg = {
  id: string;
  from: string; // userId
  name: string;
  text: string;
  ts: number;
  to: string | null; // private recipient userId
  room: number;
};

export type Caption = { id: string; from: string; name: string; text: string; ts: number; final: boolean };
export type Reaction = { id: string; from: string; emoji: string; ts: number };

type Cmd =
  | { type: "mute"; target: string }
  | { type: "stopVideo"; target: string }
  | { type: "muteAll" }
  | { type: "lowerHands" }
  | { type: "lowerHand"; target: string }
  | { type: "remove"; target: string }
  | { type: "askUnmute"; target: string }
  | { type: "suspend" }
  | { type: "stopShare"; target: string };

export type Phase = "connecting" | "waiting-host" | "waiting-room" | "locked" | "in" | "removed" | "ended" | "left" | "error";

export type RemoteMedia = { cam?: MediaStream; audio?: MediaStream; screen?: MediaStream };

export type JoinOptions = {
  roomId: string;
  passcode: string;
  name: string;
  micOn: boolean;
  camOn: boolean;
  micDeviceId?: string;
  camDeviceId?: string;
  linkWaitingRoom: boolean; // from the invite link, used until the host's settings arrive
  asGuest?: boolean; // host chose to join their own meeting as a guest
  companion?: boolean; // a second device: no mic, camera or sound, just to watch the gallery and chat
  relays?: string[]; // custom signaling relays from the invite link
  title?: string;
};

const DEFAULT_SETTINGS: HostSettings = {
  title: "KlauzMeet meeting",
  waitingRoom: false,
  locked: false,
  admitted: [],
  allowChat: true,
  allowScreen: true,
  allowUnmute: true,
  spotlight: [],
  captionsForAll: false,
  ended: false,
};

const DEFAULT_BREAKOUTS: Breakouts = {
  open: false,
  rooms: [],
  assign: {},
  selfSelect: false,
  endsAt: 0,
  broadcast: null,
  voiceTo: null,
};

const uid = () => crypto.randomUUID().slice(0, 8);

// Minimal SpeechRecognition typing (not in TS DOM lib everywhere)
type SR = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
};
export const speechSupported = () =>
  typeof window !== "undefined" &&
  ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

// ---------- engine ----------

export class Meeting {
  version = 0;
  phase: Phase = "connecting";
  error = "";
  notice: { text: string; at: number } | null = null;

  companion = false;
  roomId: string;
  hostUserId: string | null;
  selfUserId = "";
  selfPeerId = "";

  // local media
  audioOut: MediaStream | null = null; // my microphone, sent to everyone in my room
  videoOut: MediaStream | null = null; // my camera, sent only to people who have me on screen
  localPreview = new MediaStream(); // what we show ourselves
  private curAudio: MediaStreamTrack | null = null;
  private curVideo: MediaStreamTrack | null = null;
  private placeholderVideo: MediaStreamTrack | null = null;
  private realMic: MediaStreamTrack | null = null;
  screenStream: MediaStream | null = null;
  micOn = false;
  camOn = false;
  micDeviceId?: string;
  camDeviceId?: string;

  // remote
  remote = new Map<string, RemoteMedia>(); // by peerId
  peerUser = new Map<string, string>(); // peerId -> userId
  speaking = new Set<string>(); // userIds
  activeSpeaker: string | null = null;

  chat: ChatMsg[] = [];
  unread = 0;
  chatOpen = false;
  captions: Caption[] = [];
  liveCaptions = new Map<string, Caption>(); // latest interim per user
  reactions: Reaction[] = [];
  captionsOn = false;

  private room!: Room & RolesPluginApi;
  private profileState!: ReturnType<Meeting["makeProfile"]>;
  private myProfile: PeerProfile | null = null;
  private settingsState!: ReturnType<Meeting["makeSettings"]>;
  private notesState!: ReturnType<Meeting["makeNotes"]>;
  private breakoutState!: ReturnType<Meeting["makeBreakouts"]>;
  private pollsState!: ReturnType<Meeting["makePolls"]>;
  private answersState!: ReturnType<Meeting["makeAnswers"]>;
  private wantsState!: ReturnType<Meeting["makeWants"]>;
  private questionsState!: ReturnType<Meeting["makeQuestions"]>;
  private votesState!: ReturnType<Meeting["makeVotes"]>;
  private qaMetaState!: ReturnType<Meeting["makeQaMeta"]>;
  private actions!: ReturnType<Meeting["makeActions"]>;

  private sentTo = new Map<MediaStream, Set<string>>();
  private meters = new Map<string, ReturnType<typeof makeLevelMeter>>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private listeners = new Set<() => void>();
  private recognition: SR | null = null;
  private linkWaitingRoom: boolean;
  private initialTitle?: string;
  private speakerSince = 0;
  private lastBroadcastSeen = 0;

  constructor(private opts: JoinOptions) {
    this.roomId = opts.roomId;
    this.companion = !!opts.companion;
    this.hostUserId = splitRoomId(opts.roomId).host;
    this.linkWaitingRoom = opts.linkWaitingRoom;
    this.initialTitle = opts.title;
    this.micDeviceId = opts.micDeviceId;
    this.camDeviceId = opts.camDeviceId;
  }

  errorLog: string[] = [];
  /** Connection diagnostics for the info panel. */
  diagnostics() {
    const names = ["connecting", "open", "closing", "closed"];
    let relays: { url: string; state: string }[] = [];
    try {
      relays = Object.entries(getRelaySockets()).map(([url, ws]) => ({ url, state: names[ws.readyState] ?? "?" }));
    } catch {
      /* ignore */
    }
    const peers = this.room ? Object.entries(this.room.getPeers()).map(([id, p]) => ({
      id: id.slice(0, 6),
      user: (this.profile(p.userId)?.name ?? p.userId.slice(0, 6)),
      state: p.connection?.connectionState ?? (p.direct ? "direct" : "relayed"),
    })) : [];
    return { relays, peers, errors: this.errorLog };
  }

  get passcode() {
    return this.opts.passcode;
  }
  get relays() {
    return this.opts.relays ?? [];
  }
  /** My current outgoing audio+video (after device swaps), e.g. for recording. */
  private selfStreamCache: { a: MediaStreamTrack | null; v: MediaStreamTrack | null; s: MediaStream } | null = null;
  selfStream(): MediaStream | null {
    if (!this.curAudio || !this.curVideo) return null;
    const c = this.selfStreamCache;
    if (c && c.a === this.curAudio && c.v === this.curVideo) return c.s;
    const s = new MediaStream([this.curAudio, this.curVideo]);
    this.selfStreamCache = { a: this.curAudio, v: this.curVideo, s };
    return s;
  }

  // ----- React glue -----
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  private bump = () => {
    this.version++;
    for (const l of this.listeners) l();
  };
  private say(text: string) {
    this.notice = { text, at: Date.now() };
    this.bump();
  }

  // ----- state factories (typed) -----
  private makeProfile(initial: PeerProfile) {
    return this.room.makeUserState<PeerProfile>("profile", initial, { roles: "*" });
  }
  private makeSettings() {
    return this.room.makeState<HostSettings>("settings", DEFAULT_SETTINGS, { roles: ["admin", "host", "cohost"] });
  }
  private makeBreakouts() {
    return this.room.makeState<Breakouts>("breakouts", DEFAULT_BREAKOUTS, { roles: ["admin", "host", "cohost"] });
  }
  private makePolls() {
    return this.room.makeState<Poll[]>("polls", [], { roles: ["admin", "host", "cohost"] });
  }
  private makeWants() {
    // whose camera I want to receive (people on my current gallery page)
    return this.room.makeUserState<string[]>("wants", [], { roles: "*" });
  }
  private makeAnswers() {
    return this.room.makeUserState<Record<string, number[]>>("answers", {}, { roles: "*" });
  }
  private makeQuestions() {
    return this.room.makeUserState<Question[]>("questions", [], { roles: "*" });
  }
  private makeVotes() {
    return this.room.makeUserState<string[]>("votes", [], { roles: "*" });
  }
  private makeNotes() {
    // shared meeting notes that everyone can edit live
    return this.room.makeState<SharedNotes>("notes", { text: "", by: "", name: "", at: 0 }, { roles: "*" });
  }
  private makeQaMeta() {
    return this.room.makeState<QaMeta>("qa", {}, { roles: ["admin", "host", "cohost"] });
  }
  private makeActions() {
    const r = this.room;
    return {
      chat: r.makeAction<ChatMsg>("chat"),
      react: r.makeAction<Reaction>("react"),
      caption: r.makeAction<Caption>("caption"),
      cmd: r.makeAction<Cmd>("cmd", { roles: ["admin", "host", "cohost"] }),
      qaPrivate: r.makeAction<{ qkey: string; text: string; name: string }>("qa-private", {
        roles: ["admin", "host", "cohost"],
      }),
      history: r.makeAction<null, { chat: ChatMsg[]; captions: Caption[] }>("history", { kind: "request" }),
    };
  }

  // ----- joining -----
  async join() {
    const o = this.opts;
    try {
      // 1) local media, with placeholders so devices can be swapped later
      this.placeholderVideo = blackVideoTrack();
      let audio: MediaStreamTrack;
      try {
        this.realMic = await getMic(o.micDeviceId);
        audio = this.realMic;
      } catch {
        this.realMic = null;
        audio = silentAudioTrack();
      }
      this.micOn = !!this.realMic && o.micOn;
      audio.enabled = this.micOn || !this.realMic;
      let video: MediaStreamTrack = this.placeholderVideo;
      if (o.camOn) {
        try {
          video = await getCamera(getSettings().lowBandwidth, o.camDeviceId);
          this.camOn = true;
        } catch {
          this.camOn = false;
        }
      }
      this.curAudio = audio;
      this.curVideo = video;
      this.audioOut = new MediaStream([audio]);
      this.videoOut = new MediaStream([video]);
      this.refreshPreview();

      // 2) identity: the host uses their saved key; guests get a throwaway one
      const hostId = await getHostIdentity();
      const amHost = !o.asGuest && this.hostUserId === hostId.userId;
      // Everyone joins with their own saved key, so a removed person can't come back just by
      // reloading. Only a host previewing their own meeting "as a guest" uses a throwaway one.
      const identity: UserIdentity | "none" = o.asGuest ? "none" : hostId;
      void amHost;
      const turn = turnServers();

      this.room = joinRoom(
        {
          appId: APP_ID,
          password: o.passcode || undefined,
          ...(o.relays?.length ? { relayConfig: { urls: o.relays } } : {}),
          identity,
          ...(turn.length ? { turnConfig: turn as TurnServerConfig[] } : {}),
          // "Hide my IP": only connect through the TURN relay, never directly
          ...(turn.length && getSettings().hideIp ? { rtcConfig: { iceTransportPolicy: "relay" as RTCIceTransportPolicy } } : {}),
          use: [roles()],
        },
        this.roomId,
      ) as unknown as Room & RolesPluginApi;

      this.room.onError((err) => {
        this.errorLog = [...this.errorLog, `${new Date().toLocaleTimeString()} ${err.code}: ${err.message}`].slice(-12);
        if (err.code === "banned") {
          this.phase = "removed";
          this.bump();
        } else if (err.code === "decrypt-failed") {
          this.say("Someone's passcode doesn't match. Check the invite link.");
        } else if (err.code === "relay-failed") {
          this.say("Can't reach the connection relays. Check your internet.");
        } else if (err.code === "peer-connect-failed") {
          this.say(
            err.turnConfigured
              ? "Couldn't connect to a participant."
              : "Couldn't connect to a participant. Adding a TURN server in Settings fixes most strict networks.",
          );
        }
      });

      const self = await this.room.getSelf();
      this.selfUserId = self.userId;
      this.selfPeerId = self.peerId;

      this.myProfile = {
        name: o.name,
        color: pickColor(o.name + self.userId),
        mic: this.micOn,
        cam: this.camOn,
        screen: false,
        hand: 0,
        room: -1,
        joinedAt: Date.now(),
      };
      this.profileState = this.makeProfile(this.myProfile);
      void this.profileState.set(this.myProfile);
      this.settingsState = this.makeSettings();
      this.breakoutState = this.makeBreakouts();
      this.pollsState = this.makePolls();
      this.answersState = this.makeAnswers();
      this.wantsState = this.makeWants();
      this.questionsState = this.makeQuestions();
      this.votesState = this.makeVotes();
      this.qaMetaState = this.makeQaMeta();
      this.notesState = this.makeNotes();
      this.actions = this.makeActions();
      this.loadSavedChat();

      this.wire();

      // Host: (re)open the meeting with the link's settings
      if (this.isHost) {
        const meta = this.settingsState.getMeta();
        const cur = this.settingsState.get();
        await this.settingsState.set({
          ...(meta ? cur : DEFAULT_SETTINGS),
          title: this.initialTitle || (meta ? cur.title : DEFAULT_SETTINGS.title),
          waitingRoom: meta ? cur.waitingRoom : this.linkWaitingRoom,
          ended: false,
        });
      }

      this.timers.push(setInterval(() => this.tick(), 250));
      window.addEventListener("resize", this.onResize);
      this.recompute();
    } catch (e) {
      this.phase = "error";
      this.error = e instanceof Error ? e.message : String(e);
      this.bump();
    }
  }

  private wire() {
    const r = this.room;
    const a = this.actions;

    r.onPeerJoin(({ peerId, userId }) => {
      this.peerUser.set(peerId, userId);
      this.recompute();
    });
    r.onPeerLeave(({ peerId }) => {
      this.peerUser.delete(peerId);
      this.remote.delete(peerId);
      this.meters.get(peerId)?.stop();
      this.meters.delete(peerId);
      for (const set of this.sentTo.values()) set.delete(peerId);
      this.recompute();
    });
    r.onPeerStream((stream, { peerId, userId, metadata }) => {
      this.peerUser.set(peerId, userId);
      const k = (metadata as { kind?: string } | undefined)?.kind;
      const kind: keyof RemoteMedia = k === "screen" ? "screen" : k === "audio" ? "audio" : "cam";
      const m = this.remote.get(peerId) ?? {};
      m[kind] = stream;
      this.remote.set(peerId, m);
      // audio comes on its own stream (older Klauz versions put it in the camera stream)
      if (kind === "audio" || (kind === "cam" && stream.getAudioTracks().length)) {
        this.meters.get(peerId)?.stop();
        this.meters.set(peerId, makeLevelMeter(stream));
      }
      stream.getTracks().forEach((t) => t.addEventListener("ended", () => this.bump()));
      this.bump();
    });

    this.profileState.onChange(() => this.recompute());
    this.settingsState.onChange((s, ctx) => {
      if (s.ended && !this.isHost && ctx.userId !== this.selfUserId) {
        this.phase = "ended";
        void this.leave(false);
      }
      if (s.captionsForAll && !this.captionsOn && speechSupported()) this.startCaptions();
      this.recompute();
    });
    this.breakoutState.onChange(() => this.recompute());
    this.pollsState.onChange(() => this.bump());
    this.answersState.onChange(() => this.bump());
    this.wantsState.onChange(() => this.syncMedia());
    this.questionsState.onChange(() => this.bump());
    this.votesState.onChange(() => this.bump());
    this.qaMetaState.onChange(() => this.bump());
    r.onRoleChange(() => this.recompute());

    this.notesState.onChange((n, ctx) => {
      // Hosts can make notes read-only; then edits (and unlocking) from others are ignored.
      const last = this.acceptedNotes;
      const by = ctx?.userId;
      if (by && by !== this.selfUserId && !this.isPrivileged(by) && (last.hostsOnly || !!n.hostsOnly !== !!last.hostsOnly)) return;
      this.acceptedNotes = { ...n, text: cleanText(n.text, 50_000), name: cleanName(n.name) };
      this.bump();
    });
    a.chat.onMessage((m, { userId }) => {
      if (m.from !== userId) return; // can't speak for others
      if (!this.isAdmitted(userId)) return;
      if (typeof m.id !== "string" || this.chat.some((x) => x.id === m.id)) return;
      if (!this.allowFrom(userId, "chat", 8)) return;
      m = { ...m, name: cleanName(m.name), text: cleanText(m.text, 2000), ts: Math.min(Number(m.ts) || Date.now(), Date.now() + 60_000) };
      this.chat.push(m);
      this.chat = this.chat.slice(-500);
      this.saveChat();
      if (!this.chatOpen && this.visibleChat(m)) this.unread++;
      this.bump();
    });
    a.react.onMessage((x, { userId }) => {
      if (x.from !== userId || !this.isAdmitted(userId)) return;
      if (!this.allowFrom(userId, "react", 12)) return;
      x = { ...x, emoji: cleanText(x.emoji, 8) };
      this.pushReaction(x);
    });
    a.caption.onMessage((c, { userId }) => {
      if (c.from !== userId || !this.isAdmitted(userId)) return;
      if (!this.allowFrom(userId, "caption", 40)) return;
      c = { ...c, name: cleanName(c.name), text: cleanText(c.text, 500) };
      this.addCaption(c);
    });
    a.qaPrivate.onMessage((m) => {
      this.say(`Private answer from ${m.name}: ${m.text}`);
    });
    // Recent chat and captions for late joiners, but only for people who have been let in.
    a.history.onRequest((_req, { userId }) => {
      if (this.phase !== "in" || !this.isAdmitted(userId)) return { chat: [], captions: [] };
      return {
        chat: this.chat.filter((m) => !m.to && m.room === -1).slice(-200),
        captions: this.captions.slice(-300),
      };
    });
    a.cmd.onMessage((c) => this.handleCmd(c));

  }

  // Late joiner: once I'm let in, ask a verified host or co-host (never just anyone) for recent chat.
  private historyState: "todo" | "asking" | "done" = "todo";
  private async fetchHistory() {
    if (this.historyState !== "todo" || this.phase !== "in") return;
    const target = [...this.peerUser.entries()].find(([, u]) => u !== this.selfUserId && this.isPrivileged(u));
    if (!target) return;
    this.historyState = "asking";
    try {
      const h = await this.actions.history.request(null, { target: target[0], timeoutMs: 5000 });
      if (!this.isPrivileged(target[1])) throw new Error("not a host");
      const chat = (Array.isArray(h?.chat) ? h.chat : []).slice(-200).flatMap((m) =>
        typeof m?.id === "string" && typeof m.from === "string"
          ? [{ ...m, to: null, room: -1, name: cleanName(m.name), text: cleanText(m.text, 2000), ts: Math.min(Number(m.ts) || 0, Date.now()) }]
          : [],
      );
      const caps = (Array.isArray(h?.captions) ? h.captions : []).slice(-300).flatMap((c) =>
        typeof c?.id === "string" ? [{ ...c, name: cleanName(c.name), text: cleanText(c.text, 500), ts: Math.min(Number(c.ts) || 0, Date.now()) }] : [],
      );
      const known = new Set(this.chat.map((m) => m.id));
      this.chat = [...chat.filter((m) => !known.has(m.id)), ...this.chat].sort((x, y) => x.ts - y.ts);
      const kc = new Set(this.captions.map((c) => c.id));
      this.captions = [...caps.filter((c) => !kc.has(c.id)), ...this.captions].sort((x, y) => x.ts - y.ts);
      this.historyState = "done";
      this.bump();
    } catch {
      this.historyState = "todo";
    }
  }

  private async setProfile(fn: (p: PeerProfile) => PeerProfile) {
    if (!this.myProfile) return;
    this.myProfile = fn(this.myProfile);
    this.bump();
    await this.profileState.set(this.myProfile);
  }

  // ----- derived info -----
  get settings(): HostSettings {
    if (!this.settingsState) return { ...DEFAULT_SETTINGS, waitingRoom: this.linkWaitingRoom };
    const meta = this.settingsState.getMeta();
    return meta ? this.settingsState.get() : { ...DEFAULT_SETTINGS, waitingRoom: this.linkWaitingRoom };
  }
  get breakouts(): Breakouts {
    return this.breakoutState?.get() ?? DEFAULT_BREAKOUTS;
  }
  get polls(): Poll[] {
    return this.pollsState?.get() ?? [];
  }
  get qaMeta(): QaMeta {
    return this.qaMetaState?.get() ?? {};
  }
  rolesOf(userId: string): string[] {
    if (!this.room) return [];
    if (userId === this.selfUserId) return this.room.getRoles();
    return this.room.getRoles(userId);
  }
  isHostUser = (userId: string) => {
    const r = this.rolesOf(userId);
    return r.includes("admin") || r.includes("host") || userId === this.hostUserId;
  };
  isCohostUser = (userId: string) => this.rolesOf(userId).includes("cohost");
  isPrivileged = (userId: string) => this.isHostUser(userId) || this.isCohostUser(userId);
  get isHost() {
    return !!this.selfUserId && !this.opts.asGuest && this.isHostUser(this.selfUserId);
  }
  /** The meeting's creator: the only one who can grant roles and ban. */
  get isCreator() {
    return !!this.selfUserId && this.selfUserId === this.hostUserId && !this.opts.asGuest;
  }
  get canModerate() {
    return !!this.selfUserId && this.isPrivileged(this.selfUserId);
  }

  isAdmitted(userId: string): boolean {
    const s = this.settings;
    if (this.isPrivileged(userId)) return true;
    if (!s.waitingRoom && !s.locked) return true;
    return s.admitted.includes(userId);
  }

  /** All users currently online, with their profile. */
  people(): { userId: string; p: PeerProfile; self: boolean }[] {
    if (!this.profileState) return [];
    const all = { ...this.profileState.getAll() };
    if (this.myProfile) all[this.selfUserId] = this.myProfile;
    const online = new Set([this.selfUserId, ...this.peerUser.values()]);
    return Object.entries(all)
      .filter(([u]) => online.has(u))
      .map(([userId, p]) => ({ userId, p: userId === this.selfUserId ? p : Meeting.clean(p), self: userId === this.selfUserId }))
      .sort((x, y) => x.p.joinedAt - y.p.joinedAt);
  }
  profile(userId: string): PeerProfile | undefined {
    if (userId === this.selfUserId && this.myProfile) return this.myProfile;
    const p = this.profileState?.getAll()[userId];
    return p && Meeting.clean(p);
  }
  private static cleanCache = new WeakMap<PeerProfile, PeerProfile>();
  /** Others' profiles with safe names (no hidden characters, sensible length). */
  private static clean(p: PeerProfile): PeerProfile {
    let c = Meeting.cleanCache.get(p);
    if (!c) {
      c = { ...p, name: cleanName(p.name), color: /^#[0-9a-f]{3,8}$/i.test(p.color) ? p.color : "#64748b" };
      Meeting.cleanCache.set(p, c);
    }
    return c;
  }
  get me(): PeerProfile | undefined {
    return this.selfUserId ? this.profile(this.selfUserId) : undefined;
  }
  get myRoom() {
    return this.me?.room ?? -1;
  }
  hostOnline(): boolean {
    return this.people().some((x) => this.isHostUser(x.userId));
  }
  /** People in my current room who are admitted (for the video grid). */
  roomPeople() {
    const room = this.myRoom;
    return this.people().filter((x) => x.p.room === room && this.isAdmitted(x.userId));
  }
  waitingPeople() {
    return this.people().filter((x) => !this.isAdmitted(x.userId));
  }
  peerIdsOf(userId: string) {
    return [...this.peerUser.entries()].filter(([, u]) => u === userId).map(([p]) => p);
  }
  mediaOf(userId: string): RemoteMedia {
    for (const pid of this.peerIdsOf(userId)) {
      const m = this.remote.get(pid);
      if (m) return m;
    }
    return {};
  }

  // ----- recompute who gets my media; phase -----
  private recompute() {
    if (!this.room || ["removed", "ended", "left", "error"].includes(this.phase)) {
      this.bump();
      return;
    }
    const me = this.selfUserId;
    const s = this.settings;
    let phase: Phase = "in";
    if (!this.isAdmitted(me)) {
      if (s.locked && !s.waitingRoom) phase = "locked";
      else phase = this.hostOnline() ? "waiting-room" : "waiting-host";
    }
    this.phase = phase;
    if (phase === "in") void this.fetchHistory();

    // breakout assignment
    const b = this.breakouts;
    const myRoom = this.myRoom;
    if (this.me) {
      let want = myRoom;
      if (!b.open) {
        want = -1;
        this.appliedAssign = undefined;
      } else {
        // Only a new assignment from the host moves me; otherwise I stay where I chose.
        const a = b.assign[me];
        if (a !== undefined && a !== this.appliedAssign) {
          want = a;
          this.appliedAssign = a;
        }
      }
      if (want >= b.rooms.length) want = -1;
      if (want !== myRoom) {
        void this.setProfile((p) => ({ ...p, room: want }));
        if (want !== -1) this.say(`You joined ${b.rooms[want]}`);
        else if (myRoom !== -1) this.say("You're back in the main room");
      }
      if (b.broadcast && b.broadcast.at > this.lastBroadcastSeen) {
        this.lastBroadcastSeen = b.broadcast.at;
        if (Date.now() - b.broadcast.at < 60_000) this.say(`📢 Host: ${b.broadcast.text}`);
      }
    }

    this.computePlan();
    this.syncMedia();
    this.bump();
  }
  private appliedAssign: number | undefined = undefined;

  private desiredTargets(): string[] {
    if (this.phase !== "in") return [];
    const myRoom = this.myRoom;
    const out: string[] = [];
    for (const [peerId, userId] of this.peerUser) {
      const p = this.profile(userId);
      if (!p || p.room !== myRoom) continue;
      if (!this.isAdmitted(userId)) continue;
      out.push(peerId);
    }
    return out;
  }

  private syncMedia() {
    const targets = new Set(this.desiredTargets());
    const streams: [MediaStream, string][] = [];
    if (this.audioOut) streams.push([this.audioOut, "audio"]);
    if (this.videoOut) streams.push([this.videoOut, "cam"]);
    if (this.screenStream) streams.push([this.screenStream, "screen"]);
    // Video goes only to people who have me on their screen (or whose app doesn't say).
    const videoTargets = new Set([...targets].filter((pid) => {
      const u = this.peerUser.get(pid);
      const w = u ? this.wantsOf(u) : null;
      return !w || w.includes(this.selfUserId);
    }));
    // A host speaking to all breakout rooms sends their voice to everyone.
    const audioTargets = new Set(targets);
    if (this.voiceBroadcaster === this.selfUserId && this.phase === "in")
      for (const [peerId, userId] of this.peerUser) if (this.isAdmitted(userId)) audioTargets.add(peerId);
    for (const [stream, kind] of streams) {
      const want = kind === "cam" ? videoTargets : kind === "audio" ? audioTargets : targets;
      const sent = this.sentTo.get(stream) ?? new Set<string>();
      const add = [...want].filter((t) => !sent.has(t));
      const remove = [...sent].filter((t) => !want.has(t));
      if (add.length) {
        add.forEach((t) => sent.add(t));
        this.room.addStream(stream, { target: add, metadata: { kind } }).catch(() => add.forEach((t) => sent.delete(t)));
      }
      if (remove.length) {
        remove.forEach((t) => sent.delete(t));
        this.room.removeStream(stream, { target: remove });
      }
      this.sentTo.set(stream, sent);
    }
  }

  // ----- periodic: speaking detection, breakout timer -----
  private localMeter: ReturnType<typeof makeLevelMeter> | null = null;
  private tick() {
    const levels = new Map<string, number>();
    for (const [peerId, meter] of this.meters) {
      const u = this.peerUser.get(peerId);
      if (u) levels.set(u, Math.max(levels.get(u) ?? 0, meter.level()));
    }
    if (this.realMic && this.micOn) {
      if (!this.localMeter) this.localMeter = makeLevelMeter(new MediaStream([this.realMic]));
      levels.set(this.selfUserId, this.localMeter.level());
    }
    const room = new Set(this.roomPeople().map((x) => x.userId));
    const speaking = new Set<string>();
    let loudest: string | null = null;
    let max = 0.08;
    for (const [u, l] of levels) {
      if (!room.has(u)) continue;
      const p = this.profile(u);
      if (p && !p.mic) continue;
      if (l > 0.06) speaking.add(u);
      if (l > max) {
        max = l;
        loudest = u;
      }
    }
    let changed = speaking.size !== this.speaking.size || [...speaking].some((u) => !this.speaking.has(u));
    this.speaking = speaking;
    const now = Date.now();
    if (loudest && loudest !== this.activeSpeaker && now - this.speakerSince > 1500) {
      this.activeSpeaker = loudest;
      this.recentSpeakers = [loudest, ...this.recentSpeakers.filter((x) => x !== loudest)].slice(0, 25);
      if (this.view === "speakers") this.computePlan();
      this.speakerSince = now;
      changed = true;
    }
    // expire reactions
    const before = this.reactions.length;
    this.reactions = this.reactions.filter((r) => now - r.ts < 4500);
    if (this.reactions.length !== before) changed = true;
    // breakout timer (host closes rooms)
    const b = this.breakouts;
    if (this.canModerate && b.open && b.endsAt && now > b.endsAt + 60_000) void this.closeBreakouts();
    if (changed) this.bump();
  }

  // ----- my controls -----
  private refreshPreview() {
    this.localPreview = new MediaStream(this.curVideo && this.camOn ? [this.curVideo] : []);
  }

  async setMic(on: boolean) {
    if (on && !this.settings.allowUnmute && !this.canModerate) {
      this.say("The host has turned off unmuting. Raise your hand to ask.");
      return;
    }
    if (on && !this.realMic) {
      try {
        const t = await getMic(this.micDeviceId);
        if (this.curAudio) await this.room.replaceTrack(this.curAudio, t);
        this.curAudio = t;
        this.realMic = t;
      } catch {
        this.say("Microphone not available. Check your browser's permission.");
        return;
      }
    }
    this.micOn = on;
    if (this.realMic) this.realMic.enabled = on;
    if (!on) this.localMeter = null;
    await this.setProfile((p) => ({ ...p, mic: on }));
    if (this.captionsOn) on ? this.recognitionStart() : this.recognition?.stop();
    this.bump();
  }

  async setCam(on: boolean) {
    if (!this.room || !this.curVideo || !this.placeholderVideo) return;
    if (on) {
      try {
        const t = await getCamera(getSettings().lowBandwidth, this.camDeviceId);
        await this.room.replaceTrack(this.curVideo, t);
        if (this.curVideo !== this.placeholderVideo) this.curVideo.stop();
        this.curVideo = t;
        this.camOn = true;
      } catch {
        this.say("Camera not available. Check your browser's permission.");
        return;
      }
    } else {
      if (this.curVideo !== this.placeholderVideo) {
        const old = this.curVideo;
        await this.room.replaceTrack(old, this.placeholderVideo);
        old.stop();
        this.curVideo = this.placeholderVideo;
      }
      this.camOn = false;
    }
    this.refreshPreview();
    await this.setProfile((p) => ({ ...p, cam: this.camOn }));
    this.bump();
  }

  async switchDevice(kind: "mic" | "cam", deviceId: string) {
    if (kind === "cam") {
      this.camDeviceId = deviceId;
      if (this.camOn) {
        const t = await getCamera(getSettings().lowBandwidth, deviceId);
        await this.room.replaceTrack(this.curVideo!, t);
        this.curVideo!.stop();
        this.curVideo = t;
        this.refreshPreview();
      }
    } else {
      this.micDeviceId = deviceId;
      const t = await getMic(deviceId);
      t.enabled = this.micOn;
      await this.room.replaceTrack(this.curAudio!, t);
      this.curAudio!.stop();
      this.curAudio = t;
      this.realMic = t;
      this.localMeter = null;
    }
    this.bump();
  }

  async startScreenShare(withAudio = true) {
    if (!this.settings.allowScreen && !this.canModerate) {
      this.say("Only the host can share their screen right now.");
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      this.say("Screen sharing isn't supported in this browser.");
      return;
    }
    try {
      // surfaceSwitching lets the presenter move to another tab ("Share this tab instead")
      // without stopping the share; the meeting tab itself is left out of the picker.
      const opts = {
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: withAudio,
        surfaceSwitching: "include",
        selfBrowserSurface: "exclude",
        systemAudio: withAudio ? "include" : "exclude",
        monitorTypeSurfaces: "include",
      } as DisplayMediaStreamOptions;
      const s = await navigator.mediaDevices.getDisplayMedia(opts);
      const vt = s.getVideoTracks()[0];
      if (vt && "contentHint" in vt) vt.contentHint = "detail"; // keep text sharp
      s.getVideoTracks()[0]?.addEventListener("ended", () => void this.stopScreenShare());
      this.screenStream = s;
      await this.setProfile((p) => ({ ...p, screen: true }));
      this.syncMedia();
      this.bump();
    } catch {
      /* user cancelled */
    }
  }

  async stopScreenShare() {
    const s = this.screenStream;
    if (!s) return;
    this.screenStream = null;
    const sent = this.sentTo.get(s);
    if (sent?.size) this.room.removeStream(s, { target: [...sent] });
    this.sentTo.delete(s);
    s.getTracks().forEach((t) => t.stop());
    await this.setProfile((p) => ({ ...p, screen: false }));
    this.bump();
  }

  async rename(name: string) {
    const n = name.trim().slice(0, 40);
    if (n) await this.setProfile((p) => ({ ...p, name: n }));
  }

  async toggleHand() {
    await this.setProfile((p) => ({ ...p, hand: p.hand ? 0 : Date.now() }));
  }

  async sendChat(text: string, to: string | null) {
    const t = text.trim().slice(0, 2000);
    if (!t) return;
    if (!this.settings.allowChat && !this.canModerate) {
      this.say("The host has turned off chat.");
      return;
    }
    const m: ChatMsg = {
      id: uid(),
      from: this.selfUserId,
      name: this.me?.name ?? "Me",
      text: t,
      ts: Date.now(),
      to,
      room: this.myRoom,
    };
    this.chat.push(m);
    this.saveChat();
    const targets = to
      ? this.peerIdsOf(to)
      : this.desiredTargets();
    if (targets.length) await this.actions.chat.send(m, { target: targets });
    this.bump();
  }

  /** Is this message meant for me to see? */
  visibleChat(m: ChatMsg) {
    if (m.to) return m.to === this.selfUserId || m.from === this.selfUserId;
    return m.room === this.myRoom;
  }

  async react(emoji: string) {
    const x: Reaction = { id: uid(), from: this.selfUserId, emoji, ts: Date.now() };
    this.pushReaction(x);
    const t = this.desiredTargets();
    if (t.length) await this.actions.react.send(x, { target: t });
  }
  private pushReaction(x: Reaction) {
    this.reactions.push(x);
    this.bump();
  }

  // ----- captions (Web Speech API, each person transcribes their own voice) -----
  startCaptions() {
    if (!speechSupported()) {
      this.say("Live captions need Chrome, Edge or Safari.");
      return;
    }
    this.captionsOn = true;
    if (this.micOn) this.recognitionStart();
    this.bump();
  }
  stopCaptions() {
    this.captionsOn = false;
    this.recognition?.stop();
    this.recognition = null;
    this.bump();
  }
  private recognitionStart() {
    const Ctor = (window as unknown as Record<string, new () => SR>).SpeechRecognition ??
      (window as unknown as Record<string, new () => SR>).webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      this.recognition?.stop();
    } catch {
      /* ignore */
    }
    const rec = new Ctor();
    rec.lang = getSettings().captionLang || "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    let lineId = uid();
    let lastSent = 0;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = r[0].transcript.trim();
        if (!text) continue;
        const c: Caption = {
          id: lineId,
          from: this.selfUserId,
          name: this.me?.name ?? "Me",
          text,
          ts: Date.now(),
          final: r.isFinal,
        };
        this.addCaption(c);
        const now = Date.now();
        if (r.isFinal || now - lastSent > 400) {
          lastSent = now;
          const t = this.desiredTargets();
          if (t.length) void this.actions.caption.send(c, { target: t });
        }
        if (r.isFinal) lineId = uid();
      }
    };
    rec.onend = () => {
      if (this.captionsOn && this.micOn && this.recognition === rec) setTimeout(() => this.recognitionStart(), 300);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed") this.stopCaptions();
    };
    this.recognition = rec;
    try {
      rec.start();
    } catch {
      /* already started */
    }
  }
  private addCaption(c: Caption) {
    if (c.final) {
      this.liveCaptions.delete(c.from);
      const i = this.captions.findIndex((x) => x.id === c.id);
      if (i >= 0) this.captions[i] = c;
      else this.captions.push(c);
      this.captions = this.captions.slice(-2000);
    } else {
      this.liveCaptions.set(c.from, c);
    }
    this.bump();
  }

  // ----- polls -----
  async savePoll(p: Poll) {
    await this.pollsState.set((all) => [...all.filter((x) => x.id !== p.id), p]);
  }
  async deletePoll(id: string) {
    await this.pollsState.set((all) => all.filter((x) => x.id !== id));
  }
  async answerPoll(pollId: string, choice: number[]) {
    await this.answersState.set((a) => ({ ...a, [pollId]: choice }));
  }
  myAnswer(pollId: string): number[] | undefined {
    return this.answersState?.get()?.[pollId];
  }
  pollResults(p: Poll) {
    const all = this.answersState?.getAll() ?? {};
    const counts = p.options.map(() => 0);
    const voters: { userId: string; name: string; choice: number[]; correct: boolean }[] = [];
    for (const [userId, ans] of Object.entries(all)) {
      const c = ans?.[p.id];
      if (!c?.length) continue;
      c.forEach((i) => i < counts.length && counts[i]++);
      const correct =
        p.quiz &&
        c.length === p.correct.length &&
        c.every((i) => p.correct.includes(i));
      voters.push({ userId, name: this.profile(userId)?.name ?? "Someone", choice: c, correct });
    }
    return { counts, total: voters.length, voters };
  }

  // ----- Q&A -----
  async ask(text: string, anon: boolean) {
    const t = text.trim().slice(0, 500);
    if (!t) return;
    await this.questionsState.set((q) => [...q, { id: uid(), text: t, ts: Date.now(), anon }]);
  }
  questions() {
    const all = this.questionsState?.getAll() ?? {};
    const votes = this.votesState?.getAll() ?? {};
    const meta = this.qaMeta;
    const out: (Question & { key: string; from: string; name: string; votes: number; voted: boolean; meta: QaMeta[string] })[] = [];
    for (const [from, qs] of Object.entries(all)) {
      if (!Array.isArray(qs)) continue;
      for (const raw of qs.slice(0, 30)) {
        const q = { ...raw, text: cleanText(raw.text, 500) };
        const key = `${from}:${q.id}`;
        const m = meta[key] ?? {};
        if (m.dismissed && !this.canModerate && from !== this.selfUserId) continue;
        const v = Object.values(votes).filter((arr) => arr?.includes(key)).length;
        out.push({
          ...q,
          key,
          from,
          name: q.anon ? "Anonymous" : (this.profile(from)?.name ?? "Someone"),
          votes: v,
          voted: !!votes[this.selfUserId]?.includes(key),
          meta: m,
        });
      }
    }
    return out.sort((a, b) => b.votes - a.votes || a.ts - b.ts);
  }
  async vote(key: string) {
    await this.votesState.set((v) => (v.includes(key) ? v.filter((x) => x !== key) : [...v, key]));
  }
  async setQa(key: string, patch: QaMeta[string]) {
    await this.qaMetaState.set((m) => ({ ...m, [key]: { ...m[key], ...patch } }));
  }
  async answerPrivately(key: string, text: string) {
    const from = key.split(":")[0];
    const targets = this.peerIdsOf(from);
    if (targets.length)
      await this.actions.qaPrivate.send({ qkey: key, text, name: this.me?.name ?? "Host" }, { target: targets });
    await this.setQa(key, { answered: true });
  }

  // ----- host controls -----
  async updateSettings(patch: Partial<HostSettings>) {
    await this.settingsState.set((s) => {
      const base = this.settingsState.getMeta() ? s : { ...DEFAULT_SETTINGS, waitingRoom: this.linkWaitingRoom };
      const next = { ...base, ...patch };
      // Turning on waiting room / lock keeps everyone already inside admitted.
      if ((patch.waitingRoom || patch.locked) && !(base.waitingRoom || base.locked)) {
        next.admitted = [...new Set([...base.admitted, ...this.people().map((x) => x.userId)])];
      }
      return next;
    });
  }
  async admit(userIds: string[]) {
    await this.settingsState.set((s) => ({ ...s, admitted: [...new Set([...s.admitted, ...userIds])] }));
  }
  private sendCmd(c: Cmd) {
    return this.actions.cmd.send(c);
  }
  async muteUser(userId: string) {
    await this.sendCmd({ type: "mute", target: userId });
  }
  async askUnmute(userId: string) {
    await this.sendCmd({ type: "askUnmute", target: userId });
  }
  async stopVideo(userId: string) {
    await this.sendCmd({ type: "stopVideo", target: userId });
  }
  async stopShareOf(userId: string) {
    await this.sendCmd({ type: "stopShare", target: userId });
  }
  async muteAll() {
    await this.sendCmd({ type: "muteAll" });
  }
  async lowerHand(userId: string) {
    await this.sendCmd({ type: "lowerHand", target: userId });
  }
  async lowerAllHands() {
    await this.sendCmd({ type: "lowerHands" });
  }
  async remove(userId: string) {
    await this.sendCmd({ type: "remove", target: userId });
    // Only the meeting's creator can ban (so they can't rejoin); other hosts just remove.
    if (this.isCreator) await this.room.ban(userId, { reason: "Removed by host" }).catch(() => {});
  }
  async setCohost(userId: string, on: boolean) {
    if (on) await this.room.grantRole(userId, "cohost");
    else await this.room.revokeRole(userId, "cohost");
    this.bump();
  }
  /** Give someone full host controls (anyone can be made host). */
  async setHost(userId: string, on: boolean) {
    if (on) await this.room.grantRole(userId, "host");
    else await this.room.revokeRole(userId, "host");
    this.say(on ? `${this.profile(userId)?.name ?? "They"} can now host the meeting.` : "Host role removed.");
    this.bump();
  }

  // ----- gallery: pages, active speakers, and whose video to receive -----
  view: "gallery" | "speakers" = "gallery";
  page = 0;
  pageSize = Meeting.computePageSize();
  pinned: string | null = null;
  recentSpeakers: string[] = [];
  plan: GalleryPlan = { page: 0, pageCount: 1, pageIdentities: [], subscribeVideo: new Set() };
  private lastWants = "";
  private wantsTimer: ReturnType<typeof setTimeout> | null = null;

  private onResize = () => {
    const n = Meeting.computePageSize();
    if (n !== this.pageSize) {
      this.pageSize = n;
      this.computePlan();
    }
  };
  static computePageSize() {
    if (typeof window === "undefined") return 25;
    // Test hook: localStorage "klauz.debug.pageSize" forces a page size.
    const forced = Number(globalThis.localStorage?.getItem("klauz.debug.pageSize"));
    if (forced > 0) return forced;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w < 600) return 6;
    if (w < 1000 || h < 640) return 9;
    if (w < 1400) return 16;
    return 25;
  }
  wantsOf(userId: string): string[] | null {
    if (!this.wantsState) return null;
    const meta = this.wantsState.getMeta(userId);
    return meta ? this.wantsState.get(userId) : null;
  }
  setPage(p: number) {
    this.page = Math.max(0, p);
    this.computePlan();
  }
  setView(v: "gallery" | "speakers") {
    this.view = v;
    this.page = 0;
    this.computePlan();
  }
  pin(userId: string | null) {
    this.pinned = userId;
    this.computePlan();
  }
  computePlan() {
    const people = this.roomPeople();
    this.plan = planGallery({
      people: people.map(({ userId, p, self }) => ({
        identity: userId,
        isLocal: self,
        hasCamera: p.cam,
        isScreenSharing: p.screen,
        role: this.isHostUser(userId) ? "host" : this.isCohostUser(userId) ? "cohost" : "participant",
        joinedAt: p.joinedAt,
        handRaisedAt: p.hand,
      })),
      page: this.page,
      pageSize: this.pageSize,
      view: this.view,
      activeSpeakers: this.recentSpeakers,
      pinned: this.pinned ? [this.pinned] : [],
      spotlight: this.settings.spotlight,
    });
    this.page = this.plan.page;
    // Tell others whose video I want (debounced so paging fast doesn't spam).
    const wants = [...this.plan.subscribeVideo].sort();
    const key = wants.join(",");
    if (key !== this.lastWants && this.wantsState) {
      this.lastWants = key;
      if (this.wantsTimer) clearTimeout(this.wantsTimer);
      this.wantsTimer = setTimeout(() => void this.wantsState.set(wants).catch(() => {}), 250);
    }
    this.bump();
  }
  /** Should this person's camera be shown on my screen right now? */
  showsVideo(userId: string) {
    return userId === this.selfUserId || this.plan.subscribeVideo.has(userId);
  }
  async spotlight(userId: string, add: boolean) {
    await this.settingsState.set((s) => ({
      ...s,
      spotlight: add ? [...new Set([...s.spotlight, userId])].slice(-2) : s.spotlight.filter((u) => u !== userId),
    }));
  }
  async suspendActivities() {
    await this.updateSettings({ allowChat: false, allowScreen: false, allowUnmute: false, locked: true });
    await this.sendCmd({ type: "suspend" });
    this.say("Participant activities suspended. Meeting locked.");
  }
  async endForAll() {
    await this.settingsState.set((s) => ({ ...s, ended: true }));
    this.phase = "ended";
    await this.leave(false);
  }

  private handleCmd(c: Cmd) {
    const me = this.selfUserId;
    const forMe = !("target" in c) || c.target === me;
    if (!forMe) return;
    if (this.canModerate && (c.type === "muteAll" || c.type === "suspend")) return; // hosts aren't muted
    switch (c.type) {
      case "mute":
      case "muteAll":
        if (this.micOn) void this.setMic(false);
        this.say("The host muted you.");
        break;
      case "askUnmute":
        this.say("The host is asking you to unmute.");
        break;
      case "stopVideo":
        if (this.camOn) void this.setCam(false);
        this.say("The host turned off your camera.");
        break;
      case "stopShare":
        void this.stopScreenShare();
        this.say("The host stopped your screen share.");
        break;
      case "lowerHand":
      case "lowerHands":
        if (this.me?.hand) void this.setProfile((p) => ({ ...p, hand: 0 }));
        break;
      case "remove":
        this.phase = "removed";
        void this.leave(false);
        break;
      case "suspend":
        if (this.micOn) void this.setMic(false);
        if (this.camOn) void this.setCam(false);
        void this.stopScreenShare();
        this.say("The host paused all participant activity.");
        break;
    }
  }

  // ----- breakout rooms -----
  async openBreakouts(rooms: string[], assign: Record<string, number>, selfSelect: boolean, minutes: number) {
    await this.breakoutState.set({
      open: true,
      rooms,
      assign,
      selfSelect,
      endsAt: minutes > 0 ? Date.now() + minutes * 60_000 : 0,
      broadcast: null,
    });
  }
  async closeBreakouts() {
    await this.breakoutState.set((b) => ({ ...b, open: false, endsAt: 0, voiceTo: null }));
  }
  /** The host whose voice currently reaches every breakout room, if any. */
  get voiceBroadcaster(): string | null {
    const b = this.breakouts;
    return b.open && b.voiceTo && this.isPrivileged(b.voiceTo) ? b.voiceTo : null;
  }
  async setVoiceBroadcast(on: boolean) {
    await this.breakoutState.set((b) => ({ ...b, voiceTo: on ? this.selfUserId : null }));
    if (on && !this.micOn) await this.setMic(true);
  }

  // ----- shared notes -----
  // ----- protection against floods and impostors -----
  private limiter = new RateLimiter();
  private floodWarned = new Map<string, number>();
  /** Accepts a message from someone unless they're sending too fast. */
  private allowFrom(userId: string, kind: string, limit: number, windowMs = 10_000) {
    if (this.limiter.allow(`${kind}:${userId}`, limit, windowMs)) return true;
    const last = this.floodWarned.get(userId) ?? 0;
    if (this.canModerate && Date.now() - last > 60_000) {
      this.floodWarned.set(userId, Date.now());
      this.say(`${this.profile(userId)?.name ?? "Someone"} is sending too fast, so some of their messages were blocked. You can remove them from People.`);
    }
    return false;
  }
  /** Someone using the same name as a person who was here first. */
  nameTwin(userId: string) {
    const me = this.people().find((x) => x.userId === userId);
    if (!me) return false;
    const n = me.p.name.toLowerCase();
    return this.people().some((x) => x.userId !== userId && x.p.name.toLowerCase() === n && x.p.joinedAt < me.p.joinedAt);
  }
  /** Removes everyone in the waiting room at once (e.g. a flood of fake joiners). */
  async removeAllWaiting() {
    for (const w of this.waitingPeople()) await this.remove(w.userId);
  }
  /** Someone whose display name pretends to be a host or staff, without the role. */
  impostor(userId: string) {
    const p = this.profile(userId);
    return !!p && looksLikeStaff(p.name) && !this.isPrivileged(userId);
  }
  /** Shows the safety code with someone as a notice. */
  async showSafetyCode(userId: string) {
    const name = this.profile(userId)?.name ?? "them";
    const code = await this.safetyCodeWith(userId);
    this.say(
      code
        ? `Safety code with ${name}: ${code}. Ask them to read theirs aloud. If it matches, your call with them is private.`
        : `No direct connection with ${name} yet, so there's no safety code. Try again in a moment.`,
    );
  }
  /** Emoji code for my encrypted connection with this person; matching codes mean no one is listening in. */
  async safetyCodeWith(userId: string): Promise<string | null> {
    const peers = this.room?.getPeers() ?? {};
    for (const pid of this.peerIdsOf(userId)) {
      const pc = peers[pid]?.connection;
      const mine = sdpFingerprint(pc?.localDescription?.sdp);
      const theirs = sdpFingerprint(pc?.remoteDescription?.sdp);
      if (mine && theirs) return safetyCode(mine, theirs);
    }
    return null;
  }

  private acceptedNotes: SharedNotes = { text: "", by: "", name: "", at: 0 };
  get notes(): SharedNotes {
    return this.acceptedNotes;
  }
  get canEditNotes() {
    return !this.notes.hostsOnly || this.canModerate;
  }
  async setNotes(text: string) {
    if (!this.canEditNotes) return;
    const next = { ...this.acceptedNotes, text: text.slice(0, 50_000), by: this.selfUserId, name: this.me?.name ?? "Someone", at: Date.now() };
    this.acceptedNotes = next;
    await this.notesState.set(next);
  }
  async setNotesHostsOnly(on: boolean) {
    if (!this.canModerate) return;
    const next = { ...this.acceptedNotes, hostsOnly: on };
    this.acceptedNotes = next;
    await this.notesState.set(next);
  }

  // ----- chat kept on this device, so it survives leaving and rejoining -----
  private chatKey() {
    return `klauz.chat.${this.roomId}`;
  }
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveChat() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        const mine = this.chat.filter((m) => this.visibleChat(m)).slice(-500);
        localStorage.setItem(this.chatKey(), JSON.stringify({ at: Date.now(), chat: mine }));
      } catch {
        /* storage full */
      }
    }, 500);
  }
  private loadSavedChat() {
    try {
      const raw = localStorage.getItem(this.chatKey());
      if (!raw) return;
      const { chat } = JSON.parse(raw) as { chat: ChatMsg[] };
      const known = new Set(this.chat.map((m) => m.id));
      this.chat = [...chat.filter((m) => !known.has(m.id)), ...this.chat].sort((x, y) => x.ts - y.ts);
    } catch {
      /* ignore */
    }
  }
  /** Chat as plain text, for "Save chat". */
  chatText(): string {
    const t = (ts: number) => new Date(ts).toLocaleString([], { dateStyle: "short", timeStyle: "short" });
    const name = (u: string) => this.profile(u)?.name ?? "someone";
    return [
      `KlauzMeet chat: ${this.settings.title}`,
      "",
      ...this.chat
        .filter((m) => this.visibleChat(m))
        .map((m) => `[${t(m.ts)}] ${m.name}${m.to ? ` (privately to ${m.to === this.selfUserId ? "you" : name(m.to)})` : ""}: ${m.text}`),
    ].join("\n");
  }
  async broadcast(text: string) {
    const t = text.trim();
    if (t) await this.breakoutState.set((b) => ({ ...b, broadcast: { text: t, at: Date.now() } }));
  }
  async moveTo(userId: string, room: number) {
    await this.breakoutState.set((b) => ({ ...b, assign: { ...b.assign, [userId]: room } }));
  }
  /** Participant picks a room (self-select) or the host hops between rooms. */
  async goToRoom(room: number) {
    await this.setProfile((p) => ({ ...p, room }));
  }

  // ----- leaving -----
  async leave(setPhase = true) {
    if (setPhase) this.phase = "left";
    this.stopCaptions();
    this.timers.forEach(clearInterval);
    this.timers = [];
    window.removeEventListener("resize", this.onResize);
    this.meters.forEach((m) => m.stop());
    this.meters.clear();
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.audioOut?.getTracks().forEach((t) => t.stop());
    this.videoOut?.getTracks().forEach((t) => t.stop());
    this.curVideo?.stop();
    this.curAudio?.stop();
    this.realMic?.stop();
    try {
      await this.room?.leave();
    } catch {
      /* ignore */
    }
    this.bump();
  }

  /** Text record of the meeting, for AI and downloads. */
  record(): string {
    const lines: string[] = [];
    const t = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    lines.push(`Meeting: ${this.settings.title}`);
    lines.push(`Participants: ${this.people().map((x) => x.p.name).join(", ")}`);
    lines.push("", "## Transcript (live captions)");
    if (!this.captions.length) lines.push("(no captions were recorded)");
    for (const c of this.captions) lines.push(`[${t(c.ts)}] ${c.name}: ${c.text}`);
    lines.push("", "## Chat");
    const pub = this.chat.filter((m) => !m.to);
    if (!pub.length) lines.push("(no chat)");
    for (const m of pub) lines.push(`[${t(m.ts)}] ${m.name}: ${m.text}`);
    const qs = this.questions();
    if (qs.length) {
      lines.push("", "## Q&A");
      for (const q of qs)
        lines.push(`- ${q.name}: ${q.text} (${q.votes} votes${q.meta.answered ? ", answered" : ""}${q.meta.answer ? `; answer: ${q.meta.answer}` : ""})`);
    }
    const ps = this.polls.filter((p) => p.status !== "draft");
    if (ps.length) {
      lines.push("", "## Polls");
      for (const p of ps) {
        const r = this.pollResults(p);
        lines.push(`- ${p.question} (${r.total} answers): ${p.options.map((o, i) => `${o}: ${r.counts[i]}`).join("; ")}`);
      }
    }
    return lines.join("\n");
  }

  ensureAudio() {
    getAudioContext();
  }
}
