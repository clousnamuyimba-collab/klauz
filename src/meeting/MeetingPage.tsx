import { useEffect, useMemo, useRef, useState } from "react";
import { Meeting } from "./engine";
import { getCamera, getMic, listDevices, makeLevelMeter } from "./media";
import { MeetingRecorder, TrackRecorder, type RecSource } from "./recorder";
import { Stage } from "./ui/Stage";
import { Avatar, Icon, RemoteAudio, Video, copy, useMeeting } from "./ui/common";
import { ChatPanel, ParticipantsPanel } from "./ui/PeoplePanels";
import { BreakoutPanel, PollsPanel, QaPanel } from "./ui/EngagePanels";
import { AiPanel, CaptionOverlay, CaptionsPanel, Markdown } from "./ui/AiPanels";
import { NotesPanel } from "./ui/NotesPanel";
import { addHistory, getProfile, getSettings, saveProfile, pickColor } from "../lib/storage";
import { joinLink, prettyId, splitRoomId } from "../lib/ids";
import { downloadBlob, downloadText, inviteText } from "../lib/ics";
import { askClaude, AiError, MEETING_SYSTEM, SUMMARY_PROMPT } from "../lib/ai";
import { getMyUserId } from "./identity";

type Props = { roomId: string; passcode: string; waitingRoom: boolean; title?: string; relays: string[] };

export function MeetingPage(props: Props) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [ended, setEnded] = useState<{ m: Meeting } | null>(null);

  if (ended) return <AfterMeeting m={ended.m} onRejoin={() => (setEnded(null), setMeeting(null))} />;
  if (!meeting)
    return (
      <PreJoin
        {...props}
        onJoin={(opts) => {
          const m = new Meeting({
            roomId: props.roomId,
            passcode: opts.passcode,
            name: opts.name,
            micOn: opts.companion ? false : opts.mic,
            camOn: opts.companion ? false : opts.cam,
            micDeviceId: opts.micId,
            camDeviceId: opts.camId,
            linkWaitingRoom: props.waitingRoom,
            title: opts.asGuest ? undefined : props.title,
            asGuest: opts.asGuest,
            companion: opts.companion,
            relays: props.relays,
          });
          if (localStorage.getItem("klauz.debug.pageSize")) (window as unknown as { __meeting: Meeting }).__meeting = m;
          m.ensureAudio();
          void m.join();
          setMeeting(m);
        }}
      />
    );
  return <InMeeting m={meeting} onEnd={() => setEnded({ m: meeting })} />;
}

// ---------------- Pre-join (device check) ----------------

type JoinChoice = { name: string; mic: boolean; cam: boolean; micId?: string; camId?: string; passcode: string; asGuest?: boolean; companion?: boolean };

function PreJoin({ roomId, passcode, onJoin }: Props & { onJoin: (o: JoinChoice) => void }) {
  const profile = getProfile();
  const [name, setName] = useState(profile.name);
  const [pwd, setPwd] = useState(passcode);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [camStream, setCamStream] = useState<MediaStream | null>(null);
  const [camErr, setCamErr] = useState("");
  const [micErr, setMicErr] = useState("");
  const [level, setLevel] = useState(0);
  const [devices, setDevices] = useState<{ cams: MediaDeviceInfo[]; mics: MediaDeviceInfo[] }>({ cams: [], mics: [] });
  const [camId, setCamId] = useState<string>();
  const [micId, setMicId] = useState<string>();
  const [amHost, setAmHost] = useState(false);
  const host = splitRoomId(roomId).host;

  useEffect(() => {
    void getMyUserId().then((u) => setAmHost(u === host));
  }, [host]);

  useEffect(() => {
    let stopped = false;
    let track: MediaStreamTrack | null = null;
    if (!cam) {
      setCamStream(null);
      return;
    }
    getCamera(getSettings().lowBandwidth, camId)
      .then((t) => {
        if (stopped) return t.stop();
        track = t;
        setCamErr("");
        setCamStream(new MediaStream([t]));
        void listDevices().then(setDevices);
      })
      .catch((e) => {
        setCamErr(e?.name === "NotAllowedError" ? "Camera permission was blocked." : "No camera found.");
        setCam(false);
      });
    return () => {
      stopped = true;
      track?.stop();
    };
  }, [cam, camId]);

  useEffect(() => {
    if (!mic) return setLevel(0);
    let stopped = false;
    let track: MediaStreamTrack | null = null;
    let meter: ReturnType<typeof makeLevelMeter> | null = null;
    let timer: ReturnType<typeof setInterval>;
    getMic(micId)
      .then((t) => {
        if (stopped) return t.stop();
        track = t;
        setMicErr("");
        meter = makeLevelMeter(new MediaStream([t]));
        timer = setInterval(() => setLevel(meter!.level()), 120);
        void listDevices().then(setDevices);
      })
      .catch((e) => {
        setMicErr(e?.name === "NotAllowedError" ? "Microphone permission was blocked." : "No microphone found.");
        setMic(false);
      });
    return () => {
      stopped = true;
      clearInterval(timer);
      meter?.stop();
      track?.stop();
    };
  }, [mic, micId]);

  const [asGuest, setAsGuest] = useState(false);
  const [companion, setCompanion] = useState(false);
  const join = () => {
    const n = name.trim() || "Guest";
    if (!asGuest) saveProfile({ name: n, color: profile.color || pickColor(n) });
    onJoin({ name: companion ? `${n} (2nd device)` : n, mic, cam, micId, camId, passcode: pwd, asGuest, companion });
  };

  return (
    <div className="prejoin">
      <div className="prejoin-card">
        <div className="preview">
          {camStream ? <Video stream={camStream} mirror={getSettings().mirrorSelf} /> : <Avatar name={name || "?"} color={pickColor(name || "?")} size={96} />}
          <div className="preview-controls">
            <button className={`round ${mic ? "" : "off"}`} onClick={() => setMic(!mic)} aria-label={mic ? "Mute" : "Unmute"}>
              <Icon name={mic ? "mic" : "micOff"} />
            </button>
            <button className={`round ${cam ? "" : "off"}`} onClick={() => setCam(!cam)} aria-label={cam ? "Turn camera off" : "Turn camera on"}>
              <Icon name={cam ? "cam" : "camOff"} />
            </button>
          </div>
          {mic && (
            <div className="level" title="Mic level">
              <div style={{ width: `${Math.round(level * 100)}%` }} />
            </div>
          )}
        </div>
        <div className="prejoin-form">
          <h1>Ready to join?</h1>
          <p className="muted">
            Meeting ID {prettyId(roomId)}
            {amHost && !asGuest && <span className="tag open">You're the host</span>}
          </p>
          {amHost && (
            <label className="choice small">
              <input type="checkbox" checked={asGuest} onChange={() => setAsGuest(!asGuest)} /> Join as a guest instead (e.g. to see what
              guests see)
            </label>
          )}
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. Amina" autoFocus onKeyDown={(e) => e.key === "Enter" && join()} />
          </label>
          <label>
            Passcode <span className="muted">(only if the meeting has one)</span>
            <input value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="Leave empty if none" />
          </label>
          {devices.cams.length > 1 && (
            <label>
              Camera
              <select value={camId ?? ""} onChange={(e) => setCamId(e.target.value || undefined)}>
                {devices.cams.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {devices.mics.length > 1 && (
            <label>
              Microphone
              <select value={micId ?? ""} onChange={(e) => setMicId(e.target.value || undefined)}>
                {devices.mics.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Microphone ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(camErr || micErr) && (
            <p className="muted small">
              {[camErr, micErr].filter(Boolean).join(" ")} You can still join and turn them on later.
            </p>
          )}
          <label className="choice small" title="Use a phone or tablet to watch the gallery and chat while you present from your computer">
            <input type="checkbox" checked={companion} onChange={() => setCompanion(!companion)} /> Companion device: join with no mic, camera or
            sound, to keep an eye on people and chat while presenting from another screen
          </label>
          <button className="btn primary big full" onClick={join}>
            Join meeting
          </button>
          <a className="muted small" href="#/">
            ← Back to home
          </a>
        </div>
      </div>
    </div>
  );
}

// ---------------- In meeting ----------------

type PanelName = "people" | "chat" | "polls" | "qa" | "rooms" | "ai" | "captions" | "info" | "notes" | null;
const EMOJIS = ["👍", "👏", "❤️", "😂", "😮", "🎉"];

function InMeeting({ m, onEnd }: { m: Meeting; onEnd: () => void }) {
  useMeeting(m);
  const [panel, setPanel] = useState<PanelName>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [rec, setRec] = useState<MeetingRecorder | null>(null);
  const tracksRec = useRef<TrackRecorder | null>(null);
  const chatSaved = useRef(false);
  const [barHidden, setBarHidden] = useState(false);
  const [, force] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const started = useRef(Date.now());

  // tick the clock
  useEffect(() => {
    const t = setInterval(() => force((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // notices from the engine become toasts
  useEffect(() => {
    if (!m.notice) return;
    setToast(m.notice.text);
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [m.notice]);

  // meeting over
  useEffect(() => {
    if (["removed", "ended", "left"].includes(m.phase)) {
      void finishRecording();
      saveChatIfWanted();
      onEnd();
    }
  }, [m.phase, onEnd]);

  // warn before closing the tab
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (m.phase === "in") e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [m]);

  // keyboard shortcuts: Alt+A mic, Alt+V cam
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key.toLowerCase() === "a") void m.setMic(!m.micOn);
      if (e.key.toLowerCase() === "v") void m.setCam(!m.camOn);
      if (e.key.toLowerCase() === "s") void (m.screenStream ? m.stopScreenShare() : m.startScreenShare());
      if (e.key.toLowerCase() === "h") setBarHidden((x) => !x);
      if (e.key === "ArrowRight") m.setPage(m.plan.page + 1);
      if (e.key === "ArrowLeft") m.setPage(m.plan.page - 1);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [m]);

  const s = m.settings;
  const title = s.title;
  const link = joinLink(m.roomId, m.passcode, m.relays);

  // Record the tiles on screen plus everyone's audio.
  const streamCache = useRef(new Map<string, MediaStream>());
  const combine = (...streams: (MediaStream | undefined | null)[]) => {
    const tracks = streams.flatMap((x) => x?.getTracks() ?? []).filter((t, i, a) => a.indexOf(t) === i);
    if (!tracks.length) return null;
    const key = tracks.map((t) => t.id).join("|");
    let st = streamCache.current.get(key);
    if (!st) streamCache.current.set(key, (st = new MediaStream(tracks)));
    return st;
  };
  const recSources = (): RecSource[] => {
    const out: RecSource[] = [];
    const onPage = new Set(m.plan.pageIdentities);
    for (const { userId, p, self } of m.roomPeople()) {
      const media = self ? { cam: m.selfStream() ?? undefined, audio: undefined, screen: m.screenStream ?? undefined } : m.mediaOf(userId);
      const stream = combine(media.cam, media.audio);
      if (onPage.has(userId)) out.push({ key: userId + ":cam", label: p.name, stream, kind: "cam", camOn: p.cam && m.showsVideo(userId), color: p.color });
      else if (p.mic) out.push({ key: userId + ":audio", label: p.name, stream: combine(media.audio), kind: "audio", camOn: false, color: p.color });
      if (p.screen) out.push({ key: userId + ":screen", label: p.name, stream: (media.screen as MediaStream) ?? null, kind: "screen", camOn: true, color: p.color });
    }
    return out;
  };

  const toggleRecord = async () => {
    if (rec) {
      await finishRecording();
      setToast(getSettings().separateAudio ? "Recording and one audio file per person saved to your device." : "Recording saved to your device.");
      void m.sendChat("⏹ Recording stopped.", null);
      return;
    }
    if (!MeetingRecorder.supported()) {
      setToast("Recording isn't supported in this browser. Try Chrome, Edge or Firefox on a computer.");
      return;
    }
    const r = new MeetingRecorder(recSources, title);
    r.start();
    if (getSettings().separateAudio && TrackRecorder.supported()) {
      tracksRec.current = new TrackRecorder(recSources);
      tracksRec.current.start();
    }
    setRec(r);
    void m.sendChat("⏺ This meeting is being recorded.", null);
  };

  if (m.phase === "connecting") return <Center title="Joining…" text="Connecting to the meeting. This usually takes a few seconds." spinner />;
  if (m.phase === "error") return <Center title="Couldn't join" text={m.error} action={<a className="btn" href="#/">Back home</a>} />;
  if (m.phase === "waiting-host")
    return <Center title="Waiting for the host" text="The meeting will start when the host joins. Keep this page open." spinner action={<button className="btn" onClick={() => m.leave()}>Leave</button>} />;
  if (m.phase === "waiting-room")
    return <Center title="Please wait" text="The host will let you in soon." spinner action={<button className="btn" onClick={() => m.leave()}>Leave</button>} />;
  if (m.phase === "locked") return <Center title="This meeting is locked" text="The host has locked this meeting, so no one new can join." action={<button className="btn" onClick={() => m.leave()}>Leave</button>} />;

  const waiting = m.canModerate ? m.waitingPeople().length : 0;
  const peopleCount = m.people().filter((x) => m.isAdmitted(x.userId)).length;
  const b = m.breakouts;
  const elapsed = Math.floor((Date.now() - started.current) / 1000);
  const togglePanel = (p: PanelName) => setPanel(panel === p ? null : p);
  const openQ = m.questions().filter((q) => !q.meta.answered && !q.meta.dismissed).length;
  const livePolls = m.canModerate ? 0 : m.polls.filter((p) => p.status === "open" && !m.myAnswer(p.id)?.length).length;

  return (
    <div className={`meeting ${panel ? "with-panel" : ""} ${barHidden || (m.screenStream && getSettings().autoHideControls) ? "bar-auto" : ""}`}>
      {!m.companion &&
        m.roomPeople()
        .filter((x) => !x.self)
        .map((x) => {
          const media = m.mediaOf(x.userId);
          return (
            <span key={x.userId} hidden>
              <RemoteAudio stream={media.audio ?? media.cam} />
              {x.p.screen && <RemoteAudio stream={media.screen} />}
            </span>
          );
        })}
      {(() => {
        // a host speaking live to every breakout room
        const v = m.voiceBroadcaster;
        if (!v || v === m.selfUserId || m.companion || m.roomPeople().some((x) => x.userId === v)) return null;
        const media = m.mediaOf(v);
        return (
          <span hidden>
            <RemoteAudio stream={media.audio ?? media.cam} />
          </span>
        );
      })()}
      {m.voiceBroadcaster && m.voiceBroadcaster !== m.selfUserId && m.myRoom !== -1 && (
        <div className="voice-banner">🎙️ {m.profile(m.voiceBroadcaster)?.name ?? "The host"} is speaking to all rooms</div>
      )}

      <header className="topbar">
        <div className="row gap-s">
          <button className="icon-btn" title="Meeting info" onClick={() => togglePanel("info")}>
            <Icon name="info" />
          </button>
          <strong className="ellipsis">{title}</strong>
          {m.myRoom >= 0 && <span className="tag open">{b.rooms[m.myRoom]}</span>}
          {s.locked && (
            <span className="tag" title="Locked">
              <Icon name="lock" size={12} />
            </span>
          )}
        </div>
        <div className="row gap-s">
          {rec && <span className="rec-dot">● REC</span>}
          {(m.captionsOn || s.captionsForAll) && <span className="tag">CC</span>}
          <span className="muted mono">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </span>
          <div className="seg" role="group" aria-label="Layout">
            <button className={m.view === "gallery" ? "on" : ""} onClick={() => m.setView("gallery")} title="Gallery (pages of tiles)">
              <Icon name="grid" size={16} />
              <span>Gallery</span>
            </button>
            <button className={m.view === "speakers" ? "on" : ""} onClick={() => m.setView("speakers")} title="Active speakers">
              <Icon name="speaker" size={16} />
              <span>Speakers</span>
            </button>
          </div>
        </div>
      </header>

      <main className="stage-wrap">
        <Stage m={m} />
        <CaptionOverlay m={m} />
        <div className="reactions-layer" aria-hidden>
          {m.reactions.map((r, i) => (
            <span key={r.id} className="float-emoji" style={{ left: `${10 + ((i * 37) % 70)}%` }}>
              {r.emoji}
              <small>{m.profile(r.from)?.name}</small>
            </span>
          ))}
        </div>
        {m.roomPeople().length === 1 && (
          <div className="alone">
            <p>You're the only one here.</p>
            <button
              className="btn sm"
              onClick={async () => {
                if (await copy(link)) setToast("Invite link copied.");
              }}
            >
              <Icon name="copy" size={14} /> Copy invite link
            </button>
          </div>
        )}
        {toast && <div className="toast">{toast}</div>}
      </main>

      {panel === "people" && <ParticipantsPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "chat" && <ChatPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "polls" && <PollsPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "qa" && <QaPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "rooms" && <BreakoutPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "ai" && <AiPanel m={m} onClose={() => setPanel(null)} onOpenSettings={() => window.open("#/settings", "_blank")} />}
      {panel === "captions" && <CaptionsPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "notes" && <NotesPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "info" && <InfoPanel m={m} link={link} onClose={() => setPanel(null)} />}

      <footer className="toolbar">
        <div className="tb-group">
          <TbButton on={m.micOn} label={m.micOn ? "Mute" : "Unmute"} icon={m.micOn ? "mic" : "micOff"} danger={!m.micOn} onClick={() => m.setMic(!m.micOn)} />
          <TbButton on={m.camOn} label={m.camOn ? "Stop video" : "Start video"} icon={m.camOn ? "cam" : "camOff"} danger={!m.camOn} onClick={() => m.setCam(!m.camOn)} />
        </div>
        <div className="tb-group center">
          <TbButton
            on={!!m.screenStream}
            label={m.screenStream ? "Stop share" : "Share"}
            icon="share"
            accent={!!m.screenStream}
            onClick={() => (m.screenStream ? m.stopScreenShare() : m.startScreenShare())}
          />
          <TbButton label="People" icon="people" badge={waiting || peopleCount} badgeWarn={waiting > 0} onClick={() => togglePanel("people")} active={panel === "people"} />
          <TbButton label="Chat" icon="chat" badge={m.unread} badgeWarn onClick={() => togglePanel("chat")} active={panel === "chat"} />
          <div className="menu-wrap">
            <TbButton label="React" icon="smile" onClick={() => setEmojiOpen(!emojiOpen)} active={emojiOpen} />
            {emojiOpen && (
              <div className="menu up emoji-menu" onClick={() => setEmojiOpen(false)}>
                <div className="row">
                  {EMOJIS.map((e) => (
                    <button key={e} className="emoji" onClick={() => m.react(e)}>
                      {e}
                    </button>
                  ))}
                </div>
                <button onClick={() => m.toggleHand()}>{m.me?.hand ? "Lower hand" : "✋ Raise hand"}</button>
              </div>
            )}
          </div>
          <TbButton label="Polls" icon="poll" badge={livePolls} badgeWarn onClick={() => togglePanel("polls")} active={panel === "polls"} />
          <TbButton label="Notes" icon="notes" onClick={() => togglePanel("notes")} active={panel === "notes"} />
          <TbButton label="Q&A" icon="qa" badge={m.canModerate ? openQ : 0} onClick={() => togglePanel("qa")} active={panel === "qa"} />
          {(m.canModerate || b.open) && <TbButton label="Rooms" icon="rooms" onClick={() => togglePanel("rooms")} active={panel === "rooms"} />}
          <div className="menu-wrap">
            <TbButton label="More" icon="more" onClick={() => setMoreOpen(!moreOpen)} active={moreOpen} />
            {moreOpen && (
              <div className="menu up" onClick={() => setMoreOpen(false)}>
                <button onClick={() => togglePanel("ai")}>
                  <Icon name="ai" size={16} /> KlauzMeet AI
                </button>
                <button onClick={() => togglePanel("captions")}>
                  <Icon name="cc" size={16} /> Captions & transcript
                </button>
                <button onClick={toggleRecord}>
                  <Icon name="record" size={16} /> {rec ? "Stop recording" : "Record to this device"}
                </button>
                <button onClick={() => (m.screenStream ? m.stopScreenShare() : m.startScreenShare(true))}>
                  <Icon name="share" size={16} /> Share screen with sound
                </button>
                <button onClick={() => togglePanel("info")}>
                  <Icon name="link" size={16} /> Invite & meeting info
                </button>
                {m.canModerate && (
                  <button onClick={() => togglePanel("people")}>
                    <Icon name="shield" size={16} /> Security
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="tb-group">
          <div className="menu-wrap">
            <button className="btn danger" onClick={() => (m.isHost ? setLeaveOpen(!leaveOpen) : void leaveNow())}>
              {m.isHost ? "End" : "Leave"}
            </button>
            {leaveOpen && (
              <div className="menu up right">
                <button className="danger" onClick={() => confirm("End the meeting for everyone?") && endAll()}>
                  End meeting for all
                </button>
                <button onClick={() => void leaveNow()}>Leave meeting</button>
              </div>
            )}
          </div>
        </div>
      </footer>
    </div>
  );

  async function finishRecording() {
    const r = rec;
    const tr = tracksRec.current;
    setRec(null);
    tracksRec.current = null;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    if (r) {
      const { blob, ext } = await r.stop();
      downloadBlob(`klauzmeet-recording-${stamp}.${ext}`, blob);
    }
    if (tr) {
      const files = await tr.stop();
      const safe = (x: string) => x.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "person";
      files.forEach((f, i) => setTimeout(() => downloadBlob(`klauzmeet-audio-${stamp}-${safe(f.label)}.${f.ext}`, f.blob), 400 * (i + 1)));
    }
  }
  function saveChatIfWanted() {
    if (chatSaved.current || !getSettings().autoSaveChat) return;
    if (!m.chat.some((x) => m.visibleChat(x))) return;
    chatSaved.current = true;
    downloadText(`klauzmeet-chat-${new Date().toISOString().slice(0, 10)}.txt`, m.chatText());
  }
  async function leaveNow() {
    await finishRecording();
    saveChatIfWanted();
    await m.leave();
  }
  async function endAll() {
    await finishRecording();
    saveChatIfWanted();
    await m.endForAll();
  }
}

function TbButton({
  label,
  icon,
  onClick,
  on,
  danger,
  accent,
  active,
  badge,
  badgeWarn,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]["name"];
  onClick: () => void;
  on?: boolean;
  danger?: boolean;
  accent?: boolean;
  active?: boolean;
  badge?: number;
  badgeWarn?: boolean;
}) {
  return (
    <button className={`tb ${danger ? "danger" : ""} ${accent ? "accent" : ""} ${active ? "active" : ""}`} onClick={onClick} aria-pressed={on}>
      <span className="tb-ic">
        <Icon name={icon} />
        {!!badge && <span className={`badge ${badgeWarn ? "warn" : ""}`}>{badge}</span>}
      </span>
      <span className="tb-label">{label}</span>
    </button>
  );
}

function InfoPanel({ m, link, onClose }: { m: Meeting; link: string; onClose: () => void }) {
  useMeeting(m);
  const [copied, setCopied] = useState("");
  const pass = m.passcode;
  const invite = inviteText(m.settings.title, null, link, prettyId(m.roomId), pass);
  const [title, setTitle] = useState(m.settings.title);
  return (
    <aside className="panel">
      <header className="panel-head">
        <h2>Meeting info</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close panel">
          <Icon name="close" />
        </button>
      </header>
      <div className="panel-body">
        {m.canModerate ? (
          <label>
            Topic
            <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && m.updateSettings({ title: title.trim() })} />
          </label>
        ) : (
          <h3>{m.settings.title}</h3>
        )}
        <dl className="info">
          <dt>Meeting ID</dt>
          <dd className="mono">{prettyId(m.roomId)}</dd>
          {pass && (
            <>
              <dt>Passcode</dt>
              <dd className="mono">{pass}</dd>
            </>
          )}
          <dt>Host</dt>
          <dd>{m.people().find((x) => m.isHostUser(x.userId))?.p.name ?? "Not here yet"}</dd>
          <dt>Encryption</dt>
          <dd>End-to-end (direct peer-to-peer)</dd>
        </dl>
        <div className="stack">
          <button className="btn full" onClick={async () => (await copy(link)) && setCopied("link")}>
            <Icon name="link" size={16} /> {copied === "link" ? "Link copied" : "Copy invite link"}
          </button>
          <button className="btn full" onClick={async () => (await copy(invite)) && setCopied("invite")}>
            <Icon name="copy" size={16} /> {copied === "invite" ? "Invitation copied" : "Copy full invitation"}
          </button>
          <a className="btn full" href={`https://wa.me/?text=${encodeURIComponent(invite)}`} target="_blank" rel="noopener noreferrer">
            Share on WhatsApp
          </a>
          <a className="btn full" href={`mailto:?subject=${encodeURIComponent(m.settings.title)}&body=${encodeURIComponent(invite)}`}>
            Send by email
          </a>
        </div>
        <Diagnostics m={m} />
        <p className="muted small">
          KlauzMeet meetings run directly between browsers, so they work best with up to about 10–15 people on video (more with cameras off).
        </p>
      </div>
    </aside>
  );
}

function Diagnostics({ m }: { m: Meeting }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const d = m.diagnostics();
  const open = d.relays.filter((r) => r.state === "open").length;
  return (
    <details className="card">
      <summary>
        Connection: {open}/{d.relays.length} relays · {d.peers.length} peer{d.peers.length === 1 ? "" : "s"}
      </summary>
      <div className="small mono diag">
        {d.relays.map((r) => (
          <div key={r.url}>
            {r.state === "open" ? "🟢" : r.state === "connecting" ? "🟡" : "🔴"} {r.url.replace("wss://", "")}
          </div>
        ))}
        {d.peers.map((p) => (
          <div key={p.id}>
            👤 {p.user}: {p.state}
          </div>
        ))}
        {d.errors.map((e, i) => (
          <div key={i} className="bad">
            {e}
          </div>
        ))}
      </div>
    </details>
  );
}

function Center({ title, text, action, spinner }: { title: string; text: string; action?: React.ReactNode; spinner?: boolean }) {
  return (
    <div className="center-screen">
      {spinner && <div className="spinner" />}
      <h1>{title}</h1>
      <p className="muted">{text}</p>
      {action}
    </div>
  );
}

// ---------------- After the meeting ----------------

function AfterMeeting({ m, onRejoin }: { m: Meeting; onRejoin: () => void }) {
  const record = useMemo(() => m.record(), [m]);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const hasContent = m.captions.length > 0 || m.chat.length > 0 || m.polls.length > 0;
  const title = m.settings.title;
  const reason =
    m.phase === "removed" ? "You were removed from the meeting." : m.phase === "ended" ? "The host ended the meeting." : "You left the meeting.";

  useEffect(() => {
    addHistory({ id: m.roomId, title, at: new Date().toISOString() });
  }, [m, title]);

  const summarize = async () => {
    setBusy(true);
    setErr("");
    try {
      const s = await askClaude(MEETING_SYSTEM, `${record}\n\n---\n${SUMMARY_PROMPT}`, 1500);
      setSummary(s);
      addHistory({ id: m.roomId, title, at: new Date().toISOString(), summary: s });
    } catch (e) {
      setErr(e instanceof AiError ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen wide">
      <h1>{reason}</h1>
      <p className="muted">{title}</p>
      <div className="row gap-s wrap center">
        {m.phase === "left" && (
          <button className="btn primary" onClick={onRejoin}>
            Rejoin
          </button>
        )}
        <a className="btn" href="#/">
          Back to home
        </a>
      </div>
      {hasContent && m.phase !== "removed" && (
        <section className="card left" style={{ maxWidth: 720, width: "100%" }}>
          <h2>Meeting notes</h2>
          <div className="row gap-s wrap">
            <button className="btn" onClick={() => downloadText(`klauzmeet-notes-${new Date().toISOString().slice(0, 10)}.md`, record)}>
              <Icon name="download" size={16} /> Download transcript & chat
            </button>
            <button className="btn primary" onClick={summarize} disabled={busy}>
              <Icon name="ai" size={16} /> {busy ? "Summarizing…" : "Summarize with KlauzMeet AI"}
            </button>
          </div>
          {err && (
            <p className="bad">
              {err} <a href="#/settings">Settings</a>
            </p>
          )}
          {summary && (
            <>
              <Markdown text={summary} />
              <button className="btn sm" onClick={() => downloadText("klauzmeet-summary.md", `# ${title}\n\n${summary}`)}>
                Download summary
              </button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
