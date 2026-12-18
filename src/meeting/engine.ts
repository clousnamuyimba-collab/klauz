// KlauzMeet meeting engine (SFU edition).
//
// Media goes through a LiveKit SFU: each person uploads once (simulcast: 3
// quality layers) and the server forwards only what each viewer needs
// (dynacast + adaptive stream). The browser subscribes to video only for the
// tiles on the current gallery page plus pinned/spotlighted people, while
// audio and presence stay live for everyone, so 1,000 people is fine.
//
// Every host power is checked by the server (Edge Functions + LiveKit token
// permissions). This file never decides on its own who is a host.

import {
  ConnectionState,
  DisconnectReason,
  LocalParticipant,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  type TrackPublication,
} from "livekit-client";
import {
  parsePublicState,
  planGallery,
  roleOf,
  userIdOfIdentity,
  type PublicMeetingState,
  type Role,
  type TileCandidate,
} from "../../supabase/functions/_shared/core.ts";
import { ApiError, callFn, deviceId, getIceServers, streamAi } from "../lib/backend";
import { getSettings, pickColor } from "../lib/storage";

// ---------- types ----------

export type Person = {
  identity: string;
  userId: string;
  name: string;
  color: string;
  role: Role;
  isLocal: boolean;
  mic: boolean;
  cam: boolean;
  screen: boolean;
  hand: number;
  waiting: boolean;
  guest: boolean;
  joinedAt: number;
  speaking: boolean;
};

export type ChatMsg = { id: string; from: string; fromUser: string; name: string; text: string; ts: number; toUser: string | null };
export type Caption = { id: string; from: string; name: string; text: string; ts: number; final: boolean };
export type Reaction = { id: string; from: string; name: string; emoji: string; ts: number };

export type PollView = {
  id: string;
  question: string;
  options: string[];
  multi: boolean;
  quiz: boolean;
  anonymous: boolean;
  status: "draft" | "open" | "closed";
  shared: boolean;
  myAnswer: number[] | null;
  total: number;
  counts: number[] | null;
  correct: number[] | null;
  myCorrect: boolean | null;
  correctCount: number | null;
};
export type QuestionView = {
  id: string;
  text: string;
  name: string;
  mine: boolean;
  votes: number;
  voted: boolean;
  answered: boolean;
  live: boolean;
  dismissed: boolean;
  answer: string | null;
  createdAt: string;
};

export type Phase = "connecting" | "waiting" | "in" | "switching" | "removed" | "ended" | "left" | "error";
export type JoinOptions = { meetingId: string; passcode: string; name: string; micOn: boolean; camOn: boolean; micDeviceId?: string; camDeviceId?: string };

const uid = () => crypto.randomUUID().slice(0, 8);
const enc = new TextEncoder();
const dec = new TextDecoder();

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
export const speechSupported = () => typeof window !== "undefined" && ("SpeechRecognition" in window || "webkitSpeechRecognition" in window);

// ---------- engine ----------

export class Meeting {
  version = 0;
  phase: Phase = "connecting";
  error = "";
  errorStatus = 0;
  notice: { text: string; at: number } | null = null;
  reconnecting = false;
  audioBlocked = false;

  meetingId: string;
  room: Room | null = null;
  roomName = "";
  identity = "";
  userId = "";
  myRole: Role = "participant";
  state: PublicMeetingState | null = null;
  breakoutIndex = -1;

  // gallery
  view: "gallery" | "speakers" = "gallery";
  page = 0;
  pageSize = 25;
  pinned: string | null = null;
  recentSpeakers: string[] = [];
  plan = { page: 0, pageCount: 1, pageIdentities: [] as string[], subscribeVideo: new Set<string>() };

  // collaboration
  chat: ChatMsg[] = [];
  unread = 0;
  chatOpen = false;
  captions: Caption[] = [];
  liveCaptions = new Map<string, Caption>();
  captionsOn = false;
  reactions: Reaction[] = [];
  polls: PollView[] = [];
  questions: QuestionView[] = [];
  engageBadge = { polls: false, questions: false };
  qaPanelOpen = false;
  pollsPanelOpen = false;

  private opts: JoinOptions;
  private listeners = new Set<() => void>();
  private audioEls = new Map<string, HTMLMediaElement>();
  private audioHost: HTMLDivElement;
  private timers: ReturnType<typeof setInterval>[] = [];
  private bumpQueued = false;
  private planQueued = false;
  private recognition: SR | null = null;
  private lastBroadcast = 0;
  private appliedAssign: number | undefined = undefined;
  private wantMic: boolean;
  private wantCam: boolean;
  private engageTimer: ReturnType<typeof setTimeout> | null = null;
  private reactionWindow: number[] = [];
  private iceServers: RTCIceServer[] | undefined;

  constructor(opts: JoinOptions) {
    this.opts = opts;
    this.meetingId = opts.meetingId;
    this.wantMic = opts.micOn;
    this.wantCam = opts.camOn;
    this.audioHost = document.createElement("div");
    this.audioHost.hidden = true;
    document.body.appendChild(this.audioHost);
    this.pageSize = this.computePageSize();
  }

  // ----- React glue (batched to one render per frame, important with 1,000 people) -----
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  bump = () => {
    if (this.bumpQueued) return;
    this.bumpQueued = true;
    requestAnimationFrame(() => {
      this.bumpQueued = false;
      this.version++;
      for (const l of this.listeners) l();
    });
  };
  say(text: string) {
    this.notice = { text, at: Date.now() };
    this.bump();
  }

  get passcode() {
    return this.opts.passcode;
  }
  get isHost() {
    return this.myRole === "host";
  }
  get canModerate() {
    return this.myRole === "host" || this.myRole === "cohost";
  }
  get local(): LocalParticipant | undefined {
    return this.room?.localParticipant;
  }

  // ----- joining -----
  async join() {
    try {
      // fresh TURN credentials from our server (falls back to LiveKit's own TURN if none)
      try {
        const ice = await getIceServers();
        this.iceServers = ice.provider !== "none" ? ice.iceServers : undefined;
      } catch {
        this.iceServers = undefined;
      }
      await this.connectTo(-1);
      this.timers.push(setInterval(() => this.tick(), 1000));
      window.addEventListener("resize", this.onResize);
    } catch (e) {
      this.fail(e);
    }
  }

  private fail(e: unknown) {
    this.phase = "error";
    this.error = e instanceof Error ? e.message : String(e);
    this.errorStatus = e instanceof ApiError ? e.status : 0;
    this.bump();
  }

  /** Connect to the main room (-1) or a breakout room. */
  private async connectTo(breakout: number) {
    const tok = await callFn<{
      token: string;
      url: string;
      identity: string;
      room: string;
      role: Role;
      status: "admitted" | "waiting";
      state: PublicMeetingState;
    }>("meeting-token", {
      meetingId: this.meetingId,
      name: this.opts.name,
      passcode: this.opts.passcode,
      deviceId: deviceId(),
      breakout,
    });

    const low = getSettings().lowBandwidth;
    const room = new Room({
      adaptiveStream: true, // receive only the resolution each tile is drawn at
      dynacast: true, // stop sending layers nobody is watching
      publishDefaults: {
        simulcast: true,
        videoSimulcastLayers: low ? [VideoPresets.h180] : [VideoPresets.h180, VideoPresets.h360],
        screenShareEncoding: { maxBitrate: 1_500_000, maxFramerate: 15 },
        red: true,
        dtx: true,
      },
      videoCaptureDefaults: { resolution: (low ? VideoPresets.h360 : VideoPresets.h720).resolution, deviceId: this.opts.camDeviceId },
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: this.opts.micDeviceId },
      disconnectOnPageLeave: true,
    });
    this.wire(room);
    this.room = room;
    this.roomName = tok.room;
    this.identity = tok.identity;
    this.userId = userIdOfIdentity(tok.identity);
    this.myRole = tok.role;
    this.state = tok.state;
    this.breakoutIndex = breakout;

    await room.connect(tok.url, tok.token, {
      autoSubscribe: false, // we choose what to receive
      ...(this.iceServers ? { rtcConfig: { iceServers: this.iceServers } } : {}),
    });
    const meta = parsePublicState(room.metadata);
    if (meta) this.state = meta;
    try {
      await room.startAudio();
    } catch {
      /* needs a click; we'll show a button */
    }
    this.audioBlocked = !room.canPlaybackAudio;

    if (tok.status === "waiting") {
      this.phase = "waiting";
    } else {
      this.phase = "in";
      await this.publishWanted();
    }
    for (const p of room.remoteParticipants.values()) for (const pub of p.trackPublications.values()) this.decideAudio(pub, p);
    this.schedulePlan();
    this.applyState();
    if (this.phase === "in") void this.refreshEngage();
    this.bump();
  }

  private async publishWanted() {
    const lp = this.local!;
    if (this.wantMic) {
      try {
        await lp.setMicrophoneEnabled(true);
      } catch {
        this.wantMic = false;
        this.say(this.state?.allowUnmute === false && !this.canModerate ? "The host has turned off unmuting." : "Microphone not available.");
      }
    }
    if (this.wantCam) {
      try {
        await lp.setCameraEnabled(true);
      } catch {
        this.wantCam = false;
        this.say("Camera not available. Check your browser's permission.");
      }
    }
  }

  private wire(room: Room) {
    room
      .on(RoomEvent.ParticipantConnected, () => this.schedulePlan())
      .on(RoomEvent.ParticipantDisconnected, (p) => {
        this.recentSpeakers = this.recentSpeakers.filter((x) => x !== p.identity);
        if (this.pinned === p.identity) this.pinned = null;
        this.schedulePlan();
      })
      .on(RoomEvent.TrackPublished, (pub, p) => {
        this.decideAudio(pub, p);
        this.schedulePlan();
      })
      .on(RoomEvent.TrackUnpublished, () => this.schedulePlan())
      .on(RoomEvent.TrackSubscribed, (track, pub) => this.onSubscribed(track, pub))
      .on(RoomEvent.TrackUnsubscribed, (track) => this.onUnsubscribed(track))
      .on(RoomEvent.TrackMuted, (pub, p) => this.onMuteChange(pub, p))
      .on(RoomEvent.TrackUnmuted, (pub, p) => this.onMuteChange(pub, p))
      .on(RoomEvent.LocalTrackPublished, () => this.bump())
      .on(RoomEvent.LocalTrackUnpublished, () => this.bump())
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        for (const s of speakers) {
          this.recentSpeakers = [s.identity, ...this.recentSpeakers.filter((x) => x !== s.identity)].slice(0, 25);
        }
        if (this.view === "speakers") this.schedulePlan();
        else this.bump();
      })
      .on(RoomEvent.ParticipantAttributesChanged, () => this.schedulePlan())
      .on(RoomEvent.ParticipantNameChanged, () => this.bump())
      .on(RoomEvent.ParticipantPermissionsChanged, (_prev, p) => {
        if (p instanceof LocalParticipant) void this.onMyPermissions();
        else this.schedulePlan();
      })
      .on(RoomEvent.RoomMetadataChanged, (m) => {
        const s = parsePublicState(m);
        if (s) {
          this.state = s;
          this.applyState();
        }
      })
      .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => this.onData(payload, participant, topic))
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        this.audioBlocked = !room.canPlaybackAudio;
        this.bump();
      })
      .on(RoomEvent.Reconnecting, () => {
        this.reconnecting = true;
        this.bump();
      })
      .on(RoomEvent.Reconnected, () => {
        this.reconnecting = false;
        this.bump();
      })
      .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        if (room !== this.room || this.phase === "switching" || this.phase === "left") return;
        if (reason === DisconnectReason.PARTICIPANT_REMOVED) this.phase = "removed";
        else if (reason === DisconnectReason.ROOM_DELETED) this.phase = "ended";
        else if (reason === DisconnectReason.CLIENT_INITIATED) this.phase = "left";
        else {
          this.phase = "error";
          this.error = "You were disconnected. Check your internet and rejoin.";
        }
        this.cleanup();
        this.bump();
      });
  }

  // ----- permissions (waiting room, unmute rules) -----
  private async onMyPermissions() {
    const perm = this.local?.permissions;
    if (!perm) return;
    if (this.phase === "waiting" && perm.canSubscribe) {
      this.phase = "in";
      this.say("The host let you in.");
      await this.publishWanted();
      this.schedulePlan();
      void this.refreshEngage();
    }
    this.bump();
  }

  // ----- subscriptions: audio for everyone who's unmuted, video only for visible tiles -----
  private decideAudio(pub: TrackPublication, p: Participant) {
    if (!(pub instanceof RemoteTrackPublication) || !(p instanceof RemoteParticipant)) return;
    if (pub.kind !== Track.Kind.Audio) return;
    if (this.phase !== "in") return;
    const want = !pub.isMuted;
    if (pub.isSubscribed !== want) pub.setSubscribed(want);
  }

  private onMuteChange(pub: TrackPublication, p: Participant) {
    if (p instanceof LocalParticipant) {
      // the host muted me (server-side) or I muted myself
      if (pub.source === Track.Source.Microphone && pub.isMuted && this.wantMic) {
        this.wantMic = false;
        this.say("You're muted.");
        if (this.captionsOn) this.recognition?.stop();
      }
      if (pub.source === Track.Source.Camera && pub.isMuted && this.wantCam) {
        this.wantCam = false;
        void this.local?.setCameraEnabled(false);
      }
    } else this.decideAudio(pub, p);
    this.schedulePlan();
  }

  private onSubscribed(track: RemoteTrack, pub: RemoteTrackPublication) {
    if (track.kind === Track.Kind.Audio) {
      const el = track.attach();
      el.dataset.sid = pub.trackSid;
      this.audioHost.appendChild(el);
      this.audioEls.set(pub.trackSid, el);
    }
    this.bump();
  }
  private onUnsubscribed(track: RemoteTrack) {
    if (track.kind === Track.Kind.Audio) {
      for (const el of track.detach()) el.remove();
      if (track.sid) this.audioEls.delete(track.sid);
    }
    this.bump();
  }

  schedulePlan = () => {
    if (this.planQueued) return;
    this.planQueued = true;
    requestAnimationFrame(() => {
      this.planQueued = false;
      this.applyPlan();
    });
  };

  private applyPlan() {
    const room = this.room;
    if (!room) return;
    const people = this.peopleInRoom();
    const candidates: TileCandidate[] = people.map((x) => ({
      identity: x.identity,
      isLocal: x.isLocal,
      hasCamera: x.cam,
      isScreenSharing: x.screen,
      role: x.role,
      joinedAt: x.joinedAt,
      handRaisedAt: x.hand,
    }));
    const plan = planGallery({
      people: candidates,
      page: this.page,
      pageSize: this.pageSize,
      view: this.view,
      activeSpeakers: this.recentSpeakers,
      pinned: this.pinned ? [this.pinned] : [],
      spotlight: this.state?.spotlight ?? [],
    });
    this.plan = plan;
    this.page = plan.page;
    const screenOwner = this.screenSharer();
    if (this.phase === "in") {
      for (const p of room.remoteParticipants.values()) {
        const cam = p.getTrackPublication(Track.Source.Camera);
        if (cam) {
          const want = plan.subscribeVideo.has(p.identity) && !cam.isMuted;
          if (cam.isSubscribed !== want) cam.setSubscribed(want);
        }
        const scr = p.getTrackPublication(Track.Source.ScreenShare);
        if (scr) {
          const want = screenOwner === p.identity;
          if (scr.isSubscribed !== want) scr.setSubscribed(want);
        }
        const scrA = p.getTrackPublication(Track.Source.ScreenShareAudio);
        if (scrA) {
          const want = screenOwner === p.identity;
          if (scrA.isSubscribed !== want) scrA.setSubscribed(want);
        }
      }
    }
    this.bump();
  }

  /** The person whose screen share is shown (most recent sharer, spotlight wins). */
  screenSharer(): string | null {
    const room = this.room;
    if (!room) return null;
    let best: { id: string; at: number } | null = null;
    const all: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()];
    for (const p of all) {
      const pub = p.getTrackPublication(Track.Source.ScreenShare);
      if (!pub || pub.isMuted) continue;
      const at = p.joinedAt?.getTime() ?? 0;
      if (this.state?.spotlight.includes(p.identity)) return p.identity;
      if (!best || at >= best.at) best = { id: p.identity, at };
    }
    return best?.id ?? null;
  }

  private onResize = () => {
    const n = this.computePageSize();
    if (n !== this.pageSize) {
      this.pageSize = n;
      this.schedulePlan();
    }
  };
  private computePageSize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w < 600) return 6;
    if (w < 1000 || h < 640) return 9;
    if (w < 1400) return 16;
    return 25;
  }

  setPage(p: number) {
    this.page = Math.max(0, p);
    this.schedulePlan();
  }
  setView(v: "gallery" | "speakers") {
    this.view = v;
    this.page = 0;
    this.schedulePlan();
  }
  pin(identity: string | null) {
    this.pinned = identity;
    this.schedulePlan();
  }

  // ----- people -----
  private toPerson(p: Participant, isLocal: boolean): Person {
    const userId = p.attributes.userId || userIdOfIdentity(p.identity);
    const role = this.state ? roleOf({ host_id: this.state.hostId, co_host_ids: this.state.coHostIds }, userId) : ((p.attributes.role as Role) ?? "participant");
    const mic = p.getTrackPublication(Track.Source.Microphone);
    const cam = p.getTrackPublication(Track.Source.Camera);
    const scr = p.getTrackPublication(Track.Source.ScreenShare);
    return {
      identity: p.identity,
      userId,
      name: p.name || "Guest",
      color: pickColor(p.identity),
      role,
      isLocal,
      mic: !!mic && !mic.isMuted,
      cam: !!cam && !cam.isMuted,
      screen: !!scr && !scr.isMuted,
      hand: Number(p.attributes.hand) || 0,
      waiting: p.attributes.waiting === "1" || (isLocal && this.phase === "waiting"),
      guest: p.attributes.guest === "1",
      joinedAt: p.joinedAt?.getTime() ?? 0,
      speaking: p.isSpeaking,
    };
  }

  /** Everyone in my current room (including people in the waiting room). */
  allPeople(): Person[] {
    const room = this.room;
    if (!room) return [];
    return [this.toPerson(room.localParticipant, true), ...[...room.remoteParticipants.values()].map((p) => this.toPerson(p, false))];
  }
  /** Admitted people only (what the gallery shows). */
  peopleInRoom(): Person[] {
    return this.allPeople().filter((p) => !p.waiting);
  }
  waitingPeople(): Person[] {
    return this.allPeople().filter((p) => p.waiting && !p.isLocal);
  }
  participant(identity: string): Participant | undefined {
    const room = this.room;
    if (!room) return;
    if (room.localParticipant.identity === identity) return room.localParticipant;
    return room.remoteParticipants.get(identity);
  }
  /** Identities of one account's devices in this room. */
  identitiesOf(userId: string) {
    return this.allPeople().filter((p) => p.userId === userId).map((p) => p.identity);
  }
  get me(): Person | undefined {
    return this.room ? this.toPerson(this.room.localParticipant, true) : undefined;
  }

  // ----- state from the server (room metadata) -----
  private applyState() {
    const s = this.state;
    if (!s) return;
    if (this.userId) {
      const r = roleOf({ host_id: s.hostId, co_host_ids: s.coHostIds }, this.userId);
      if (r !== this.myRole) {
        const was = this.myRole;
        this.myRole = r;
        if (r === "host" && was !== "host") this.say("You're now the host.");
        else if (r === "cohost" && was === "participant") this.say("You're now a co-host.");
      }
    }
    if (s.ended && !this.isHost) {
      this.phase = "ended";
      void this.leave(false);
      return;
    }
    if (s.captionsForAll && !this.captionsOn && speechSupported() && this.phase === "in") this.startCaptions();

    // breakout rooms
    const b = s.breakout;
    if (this.phase === "in" || this.phase === "switching") {
      if (!b.open) {
        this.appliedAssign = undefined;
        if (this.breakoutIndex >= 0) void this.switchRoom(-1, "You're back in the main room.");
      } else {
        const a = b.assign[this.userId];
        if (a !== undefined && a !== this.appliedAssign) {
          this.appliedAssign = a;
          if (a !== this.breakoutIndex) void this.switchRoom(a, `You joined ${b.rooms[a]}.`);
        }
      }
      if (b.broadcast && b.broadcast.at > this.lastBroadcast) {
        this.lastBroadcast = b.broadcast.at;
        if (Date.now() - b.broadcast.at < 60_000) this.say(`📢 Host: ${b.broadcast.text}`);
      }
    }
    this.schedulePlan();
  }

  /** Move between the main room and breakout rooms (new LiveKit room, new token). */
  async switchRoom(index: number, message?: string) {
    if (index === this.breakoutIndex || this.phase === "switching") return;
    const old = this.room;
    this.phase = "switching";
    this.bump();
    this.wantMic = !!this.me?.mic;
    this.wantCam = !!this.me?.cam;
    this.stopCaptionsQuietly();
    try {
      await old?.disconnect(true);
      this.audioEls.forEach((el) => el.remove());
      this.audioEls.clear();
      this.recentSpeakers = [];
      this.pinned = null;
      this.page = 0;
      await this.connectTo(index);
      if (message) this.say(message);
    } catch (e) {
      if (index !== -1) {
        this.say(e instanceof Error ? e.message : "Couldn't switch rooms.");
        try {
          await this.connectTo(-1);
        } catch (e2) {
          this.fail(e2);
        }
      } else this.fail(e);
    }
  }

  // ----- data messages -----
  private onData(payload: Uint8Array, participant: RemoteParticipant | undefined, topic?: string) {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(dec.decode(payload));
    } catch {
      return;
    }
    // Messages with no participant come from our server (signed in via the LiveKit API) and are trusted.
    if (!participant) {
      if (msg.type === "cmd") {
        if (msg.cmd === "askUnmute") this.say("The host is asking you to unmute.");
        if (msg.cmd === "removed") this.phase = "removed";
        if (msg.cmd === "ended") this.phase = "ended";
        this.bump();
      } else if (msg.type === "engage") {
        const kind = msg.kind as "polls" | "questions";
        this.engageBadge[kind] = true;
        this.scheduleEngageRefresh();
      } else if (msg.type === "qaPrivate") {
        this.say(`Private answer from ${msg.from}: ${msg.text}`);
      }
      return;
    }
    const fromUser = participant.attributes.userId || userIdOfIdentity(participant.identity);
    const name = participant.name || "Guest";
    if (topic === "chat") {
      const text = String(msg.text ?? "").slice(0, 2000);
      if (!text) return;
      const m: ChatMsg = { id: String(msg.id ?? uid()), from: participant.identity, fromUser, name, text, ts: Date.now(), toUser: msg.private ? this.userId : null };
      this.chat = [...this.chat.slice(-499), m];
      if (!this.chatOpen) this.unread++;
      this.bump();
    } else if (topic === "react") {
      const emoji = String(msg.emoji ?? "").slice(0, 8);
      if (emoji) this.pushReaction({ id: uid(), from: participant.identity, name, emoji, ts: Date.now() });
    } else if (topic === "caption") {
      this.addCaption({ id: String(msg.id), from: participant.identity, name, text: String(msg.text ?? "").slice(0, 500), ts: Date.now(), final: !!msg.final });
    }
  }

  private send(topic: string, data: unknown, reliable: boolean, destinationIdentities?: string[]) {
    const lp = this.local;
    if (!lp || this.phase !== "in") return Promise.resolve();
    return lp.publishData(enc.encode(JSON.stringify(data)), { reliable, topic, ...(destinationIdentities ? { destinationIdentities } : {}) });
  }

  // ----- my controls -----
  async setMic(on: boolean) {
    const lp = this.local;
    if (!lp) return;
    if (on && this.state && !this.state.allowUnmute && !this.canModerate) {
      this.say("The host has turned off unmuting. Raise your hand to ask.");
      return;
    }
    try {
      await lp.setMicrophoneEnabled(on);
      this.wantMic = on;
      if (this.captionsOn) on ? this.recognitionStart() : this.recognition?.stop();
    } catch {
      this.say(on ? "Couldn't turn on your microphone." : "Couldn't mute.");
    }
    this.bump();
  }
  async setCam(on: boolean) {
    const lp = this.local;
    if (!lp) return;
    try {
      await lp.setCameraEnabled(on);
      this.wantCam = on;
    } catch {
      this.say("Camera not available. Check your browser's permission.");
    }
    this.bump();
  }
  async toggleScreenShare(withAudio = true) {
    const lp = this.local;
    if (!lp) return;
    const on = !lp.isScreenShareEnabled;
    if (on && this.state && !this.state.allowScreen && !this.canModerate) {
      this.say("Only the host can share their screen right now.");
      return;
    }
    try {
      await lp.setScreenShareEnabled(on, { audio: withAudio, selfBrowserSurface: "exclude", surfaceSwitching: "include", systemAudio: "include" });
    } catch {
      /* cancelled */
    }
    this.schedulePlan();
  }
  get sharing() {
    return !!this.local?.isScreenShareEnabled;
  }
  async switchDevice(kind: "audioinput" | "videoinput", deviceId: string) {
    await this.room?.switchActiveDevice(kind, deviceId);
  }
  async rename(name: string) {
    const n = name.trim().slice(0, 40);
    if (n) await this.local?.setName(n);
    this.bump();
  }
  async toggleHand() {
    const raised = Number(this.local?.attributes.hand) > 0;
    await this.local?.setAttributes({ hand: raised ? "" : String(Date.now()) });
    this.bump();
  }
  async startAudio() {
    await this.room?.startAudio();
    this.audioBlocked = !this.room?.canPlaybackAudio;
    this.bump();
  }

  async sendChat(text: string, toUser: string | null) {
    const t = text.trim().slice(0, 2000);
    if (!t) return;
    if (this.state && !this.state.allowChat && !this.canModerate) {
      this.say("The host has turned off chat.");
      return;
    }
    const id = uid();
    const targets = toUser ? this.identitiesOf(toUser) : undefined;
    try {
      await this.send("chat", { id, text: t, private: !!toUser }, true, targets);
    } catch {
      this.say("Message not sent.");
      return;
    }
    this.chat = [...this.chat.slice(-499), { id, from: this.identity, fromUser: this.userId, name: this.me?.name ?? "Me", text: t, ts: Date.now(), toUser }];
    this.bump();
  }

  async react(emoji: string) {
    this.pushReaction({ id: uid(), from: this.identity, name: this.me?.name ?? "Me", emoji, ts: Date.now() });
    await this.send("react", { emoji }, false).catch(() => {});
  }
  private pushReaction(r: Reaction) {
    // In a 1,000-person room, show at most ~12 floating reactions per 2 seconds.
    const now = Date.now();
    this.reactionWindow = this.reactionWindow.filter((t) => now - t < 2000);
    if (this.reactionWindow.length >= 12 && r.from !== this.identity) return;
    this.reactionWindow.push(now);
    this.reactions = [...this.reactions.filter((x) => now - x.ts < 4500), r];
    this.bump();
  }

  // ----- captions (each browser transcribes its own speaker) -----
  startCaptions() {
    if (!speechSupported()) {
      this.say("Live captions need Chrome, Edge or Safari.");
      return;
    }
    this.captionsOn = true;
    if (this.wantMic) this.recognitionStart();
    this.bump();
  }
  stopCaptions() {
    this.stopCaptionsQuietly();
    this.bump();
  }
  private stopCaptionsQuietly() {
    this.captionsOn = false;
    try {
      this.recognition?.stop();
    } catch {
      /* ignore */
    }
    this.recognition = null;
  }
  private recognitionStart() {
    const W = window as unknown as Record<string, new () => SR>;
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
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
        const c: Caption = { id: lineId, from: this.identity, name: this.me?.name ?? "Me", text, ts: Date.now(), final: r.isFinal };
        this.addCaption(c);
        const now = Date.now();
        if (r.isFinal || now - lastSent > 500) {
          lastSent = now;
          void this.send("caption", { id: c.id, text: c.text, final: c.final }, r.isFinal).catch(() => {});
        }
        if (r.isFinal) lineId = uid();
      }
    };
    rec.onend = () => {
      if (this.captionsOn && this.wantMic && this.recognition === rec) setTimeout(() => this.recognitionStart(), 300);
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed") this.stopCaptions();
    };
    this.recognition = rec;
    try {
      rec.start();
    } catch {
      /* already running */
    }
  }
  private addCaption(c: Caption) {
    if (c.final) {
      this.liveCaptions.delete(c.from);
      const i = this.captions.findIndex((x) => x.id === c.id && x.from === c.from);
      if (i >= 0) this.captions[i] = c;
      else this.captions.push(c);
      if (this.captions.length > 3000) this.captions = this.captions.slice(-2000);
    } else this.liveCaptions.set(c.from, c);
    this.bump();
  }

  // ----- polls & Q&A (server-validated) -----
  async refreshEngage() {
    try {
      const s = await callFn<{ polls: PollView[]; questions: QuestionView[] }>("engage", { meetingId: this.meetingId, op: "state" });
      this.polls = s.polls;
      this.questions = s.questions;
      this.bump();
    } catch {
      /* not admitted yet / offline */
    }
  }
  private scheduleEngageRefresh() {
    // 1,000 people get the same notice: spread their refreshes over ~3 seconds,
    // and only refresh now if the relevant panel is open.
    if (!this.qaPanelOpen && !this.pollsPanelOpen) {
      this.bump();
      return;
    }
    if (this.engageTimer) return;
    this.engageTimer = setTimeout(() => {
      this.engageTimer = null;
      void this.refreshEngage();
    }, 200 + Math.random() * 2800);
  }
  async engage(op: string, args: Record<string, unknown>) {
    await callFn("engage", { meetingId: this.meetingId, op, ...args });
    await this.refreshEngage();
  }

  // ----- host controls: always verified by the server -----
  async host(action: string, args: Record<string, unknown> = {}) {
    try {
      return await callFn<Record<string, unknown>>("host-action", { meetingId: this.meetingId, action, ...args });
    } catch (e) {
      this.say(e instanceof Error ? e.message : "That didn't work.");
      return null;
    }
  }

  // ----- Klauz AI (server-side, streaming) -----
  async askAi(mode: string, question: string, onText: (t: string) => void, signal?: AbortSignal) {
    await streamAi({ meetingId: this.meetingId, mode, question, context: this.record(), myName: this.me?.name }, onText, signal);
  }

  // ----- periodic -----
  private tick() {
    const now = Date.now();
    const before = this.reactions.length;
    this.reactions = this.reactions.filter((r) => now - r.ts < 4500);
    for (const [k, c] of this.liveCaptions) if (now - c.ts > 6000) this.liveCaptions.delete(k);
    // hosts watch live poll / Q&A counts (votes aren't broadcast to everyone)
    if (this.canModerate && (this.pollsPanelOpen || this.qaPanelOpen) && now % 3 === 0) void this.refreshEngage();
    if (this.reactions.length !== before || this.state?.breakout.endsAt) this.bump();
  }

  // ----- leaving -----
  async leave(setPhase = true) {
    if (setPhase) this.phase = "left";
    const r = this.room;
    this.cleanup();
    try {
      await r?.disconnect(true);
    } catch {
      /* ignore */
    }
    this.bump();
  }
  private cleanup() {
    this.stopCaptionsQuietly();
    this.timers.forEach(clearInterval);
    this.timers = [];
    window.removeEventListener("resize", this.onResize);
    this.audioEls.forEach((el) => el.remove());
    this.audioEls.clear();
  }
  dispose() {
    this.cleanup();
    this.audioHost.remove();
  }

  get connected() {
    return this.room?.state === ConnectionState.Connected;
  }

  /** Text record of the meeting, for Klauz AI and downloads. */
  record(): string {
    const t = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const lines: string[] = [`Meeting: ${this.state?.title ?? "KlauzMeet meeting"}`];
    const ppl = this.peopleInRoom();
    lines.push(`Participants (${ppl.length}): ${ppl.slice(0, 60).map((x) => x.name).join(", ")}${ppl.length > 60 ? ", …" : ""}`);
    lines.push("", "## Transcript (live captions)");
    if (!this.captions.length) lines.push("(no captions were recorded)");
    for (const c of this.captions) lines.push(`[${t(c.ts)}] ${c.name}: ${c.text}`);
    lines.push("", "## Chat");
    const pub = this.chat.filter((m) => !m.toUser);
    if (!pub.length) lines.push("(no chat)");
    for (const m of pub) lines.push(`[${t(m.ts)}] ${m.name}: ${m.text}`);
    if (this.questions.length) {
      lines.push("", "## Q&A");
      for (const q of this.questions) lines.push(`- ${q.name}: ${q.text} (${q.votes} votes${q.answered ? ", answered" : ""}${q.answer ? `; answer: ${q.answer}` : ""})`);
    }
    const ps = this.polls.filter((p) => p.status !== "draft" && p.counts);
    if (ps.length) {
      lines.push("", "## Polls");
      for (const p of ps) lines.push(`- ${p.question} (${p.total} answers): ${p.options.map((o, i) => `${o}: ${p.counts![i]}`).join("; ")}`);
    }
    return lines.join("\n");
  }
}
