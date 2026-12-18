import { useEffect, useMemo, useRef, useState } from "react";
import { Track } from "livekit-client";
import { Meeting } from "./engine";
import { getCamera, getMic, listDevices, makeLevelMeter } from "./media";
import { MeetingRecorder, type RecSource } from "./recorder";
import { Stage } from "./ui/Stage";
import { Avatar, Icon, Video, copy, useMeeting } from "./ui/common";
import { ChatPanel, ParticipantsPanel } from "./ui/PeoplePanels";
import { BreakoutPanel, PollsPanel, QaPanel } from "./ui/EngagePanels";
import { AiPanel, CaptionOverlay, CaptionsPanel, Markdown } from "./ui/AiPanels";
import { addHistory, getProfile, getSettings, pickColor, saveProfile } from "../lib/storage";
import { joinLink, prettyId } from "../lib/ids";
import { downloadBlob, downloadText, inviteText } from "../lib/ics";
import { backendConfigured, streamAi } from "../lib/backend";
import { useAuth } from "../lib/useAuth";

type Props = { meetingId: string; passcode: string };

export function MeetingPage(props: Props) {
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [ended, setEnded] = useState<Meeting | null>(null);
  const [passcode, setPasscode] = useState(props.passcode);

  useEffect(() => () => meeting?.dispose(), [meeting]);

  if (!backendConfigured)
    return <Center title="KlauzMeet isn't connected yet" text="The site owner needs to add the server settings (see the README)." action={<a className="btn" href="#/">Back home</a>} />;
  if (ended) return <AfterMeeting m={ended} onRejoin={() => (setEnded(null), setMeeting(null))} />;
  if (!meeting)
    return (
      <PreJoin
        meetingId={props.meetingId}
        passcode={passcode}
        onJoin={(o) => {
          setPasscode(o.passcode);
          const m = new Meeting({ meetingId: props.meetingId, passcode: o.passcode, name: o.name, micOn: o.mic, camOn: o.cam, micDeviceId: o.micId, camDeviceId: o.camId });
          void m.join();
          setMeeting(m);
        }}
      />
    );
  return <InMeeting m={meeting} onEnd={() => setEnded(meeting)} onRetry={() => setMeeting(null)} />;
}

// ---------------- Pre-join (device check) ----------------

type JoinChoice = { name: string; mic: boolean; cam: boolean; micId?: string; camId?: string; passcode: string };

function PreJoin({ meetingId, passcode, onJoin }: { meetingId: string; passcode: string; onJoin: (o: JoinChoice) => void }) {
  const auth = useAuth();
  const [name, setName] = useState(getProfile().name);
  const [pwd, setPwd] = useState(passcode);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [camStream, setCamStream] = useState<MediaStream | null>(null);
  const [errs, setErrs] = useState<string[]>([]);
  const [level, setLevel] = useState(0);
  const [devices, setDevices] = useState<{ cams: MediaDeviceInfo[]; mics: MediaDeviceInfo[] }>({ cams: [], mics: [] });
  const [camId, setCamId] = useState<string>();
  const [micId, setMicId] = useState<string>();

  useEffect(() => {
    if (!name && auth.user?.user_metadata?.display_name) setName(auth.user.user_metadata.display_name);
  }, [auth.user]); // eslint-disable-line react-hooks/exhaustive-deps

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
        setCamStream(new MediaStream([t]));
        void listDevices().then(setDevices);
      })
      .catch((e) => {
        setErrs((x) => [...x, e?.name === "NotAllowedError" ? "Camera permission was blocked." : "No camera found."]);
        setCam(false);
      });
    return () => {
      stopped = true;
      track?.stop();
    };
  }, [cam, camId]);

  useEffect(() => {
    if (!mic) {
      setLevel(0);
      return;
    }
    let stopped = false;
    let track: MediaStreamTrack | null = null;
    let meter: ReturnType<typeof makeLevelMeter> | null = null;
    let timer: ReturnType<typeof setInterval>;
    getMic(micId)
      .then((t) => {
        if (stopped) return t.stop();
        track = t;
        meter = makeLevelMeter(new MediaStream([t]));
        timer = setInterval(() => setLevel(meter!.level()), 120);
        void listDevices().then(setDevices);
      })
      .catch((e) => {
        setErrs((x) => [...x, e?.name === "NotAllowedError" ? "Microphone permission was blocked." : "No microphone found."]);
        setMic(false);
      });
    return () => {
      stopped = true;
      clearInterval(timer);
      meter?.stop();
      track?.stop();
    };
  }, [mic, micId]);

  const join = () => {
    const n = name.trim() || "Guest";
    saveProfile({ name: n });
    onJoin({ name: n, mic, cam, micId, camId, passcode: pwd });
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
          <p className="muted">Meeting ID {prettyId(meetingId)}</p>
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
          {errs.length > 0 && <p className="muted small">{[...new Set(errs)].join(" ")} You can still join and turn them on later.</p>}
          <button className="btn primary big full" onClick={join}>
            Join meeting
          </button>
          <p className="muted small">
            {auth.user && !auth.user.is_anonymous
              ? `Signed in as ${auth.user.email}. If you host this meeting, you'll get host controls on any device.`
              : "Joining as a guest. Sign in to keep host controls on all your devices."}
          </p>
          <a className="muted small" href="#/">
            ← Back to home
          </a>
        </div>
      </div>
    </div>
  );
}

// ---------------- In meeting ----------------

type PanelName = "people" | "chat" | "polls" | "qa" | "rooms" | "ai" | "captions" | "info" | null;
const EMOJIS = ["👍", "👏", "❤️", "😂", "😮", "🎉"];

function InMeeting({ m, onEnd, onRetry }: { m: Meeting; onEnd: () => void; onRetry: () => void }) {
  useMeeting(m);
  const [panel, setPanel] = useState<PanelName>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [rec, setRec] = useState<MeetingRecorder | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [, tick] = useState(0);
  const started = useRef(Date.now());

  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!m.notice) return;
    setToast(m.notice.text);
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [m.notice]);
  useEffect(() => {
    if (["removed", "ended", "left"].includes(m.phase)) onEnd();
  }, [m.phase, onEnd]);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (m.phase === "in") e.preventDefault();
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [m]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "a") void m.setMic(!m.me?.mic);
      if (k === "v") void m.setCam(!m.me?.cam);
      if (k === "arrowright") m.setPage(m.plan.page + 1);
      if (k === "arrowleft") m.setPage(m.plan.page - 1);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [m]);

  const s = m.state;
  const title = s?.title ?? "KlauzMeet meeting";
  const link = joinLink(m.meetingId, m.passcode);

  // Record what's on screen plus everyone's audio we're receiving.
  const streamCache = useRef(new Map<string, MediaStream>());
  const streamOf = (tracks: (MediaStreamTrack | undefined)[]) => {
    const ts = tracks.filter((t): t is MediaStreamTrack => !!t);
    const key = ts.map((t) => t.id).join("|");
    let st = streamCache.current.get(key);
    if (!st) {
      st = new MediaStream(ts);
      streamCache.current.set(key, st);
    }
    return ts.length ? st : null;
  };
  const recSources = (): RecSource[] => {
    const out: RecSource[] = [];
    const onPage = new Set(m.plan.pageIdentities);
    for (const p of m.peopleInRoom()) {
      const part = m.participant(p.identity);
      const v = part?.getTrackPublication(Track.Source.Camera)?.track?.mediaStreamTrack;
      const a = part?.getTrackPublication(Track.Source.Microphone)?.track?.mediaStreamTrack;
      if (onPage.has(p.identity)) out.push({ key: p.identity, label: p.name, stream: streamOf([v, a]), kind: "cam", camOn: p.cam, color: p.color });
      else if (a && p.mic) out.push({ key: p.identity, label: p.name, stream: streamOf([a]), kind: "audio", camOn: false, color: p.color });
    }
    const sh = m.screenSharer();
    if (sh) {
      const part = m.participant(sh);
      const v = part?.getTrackPublication(Track.Source.ScreenShare)?.track?.mediaStreamTrack;
      const a = part?.getTrackPublication(Track.Source.ScreenShareAudio)?.track?.mediaStreamTrack;
      out.push({ key: sh + ":screen", label: part?.name ?? "", stream: streamOf([v, a]), kind: "screen", camOn: true, color: "#000" });
    }
    return out;
  };
  const toggleRecord = async () => {
    if (rec) {
      const { blob, ext } = await rec.stop();
      setRec(null);
      downloadBlob(`klauzmeet-recording-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.${ext}`, blob);
      setToast("Recording saved to your device.");
      void m.sendChat("⏹ Recording stopped.", null);
      return;
    }
    if (!MeetingRecorder.supported()) return setToast("Recording isn't supported in this browser. Try Chrome, Edge or Firefox on a computer.");
    const r = new MeetingRecorder(recSources, title);
    r.start();
    setRec(r);
    void m.sendChat("⏺ This meeting is being recorded.", null);
  };
  const finishRecording = async () => {
    if (!rec) return;
    const { blob, ext } = await rec.stop();
    downloadBlob(`klauzmeet-recording.${ext}`, blob);
  };

  if (m.phase === "connecting") return <Center title="Joining…" text="Connecting to the meeting." spinner />;
  if (m.phase === "switching") return <Center title="Switching rooms…" text="One moment." spinner />;
  if (m.phase === "error")
    return (
      <Center
        title={m.errorStatus === 401 ? "Passcode needed" : "Couldn't join"}
        text={m.error}
        action={
          <div className="row gap-s">
            <button className="btn primary" onClick={onRetry}>
              {m.errorStatus === 401 ? "Enter passcode" : "Try again"}
            </button>
            <a className="btn" href="#/">
              Back home
            </a>
          </div>
        }
      />
    );
  if (m.phase === "waiting")
    return <Center title="Please wait" text="The host will let you in soon." spinner action={<button className="btn" onClick={() => m.leave()}>Leave</button>} />;

  const waiting = m.canModerate ? m.waitingPeople().length : 0;
  const count = m.peopleInRoom().length;
  const b = s?.breakout;
  const elapsed = Math.floor((Date.now() - started.current) / 1000);
  const togglePanel = (p: PanelName) => setPanel(panel === p ? null : p);
  const me = m.me;

  return (
    <div className={`meeting ${panel ? "with-panel" : ""}`}>
      <header className="topbar">
        <div className="row gap-s">
          <button className="icon-btn" title="Meeting info" onClick={() => togglePanel("info")}>
            <Icon name="info" />
          </button>
          <strong className="ellipsis">{title}</strong>
          {m.breakoutIndex >= 0 && b && <span className="tag open">{b.rooms[m.breakoutIndex]}</span>}
          {s?.locked && (
            <span className="tag" title="Locked">
              <Icon name="lock" size={12} />
            </span>
          )}
          <span className="tag">{count.toLocaleString()} in meeting</span>
        </div>
        <div className="row gap-s">
          {rec && <span className="rec-dot">● REC</span>}
          {(m.captionsOn || s?.captionsForAll) && <span className="tag">CC</span>}
          <span className="muted mono">
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
          </span>
          <div className="seg" role="group" aria-label="Layout">
            <button className={m.view === "gallery" ? "on" : ""} onClick={() => m.setView("gallery")} title="Gallery (paginated)">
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
              <small>{r.name}</small>
            </span>
          ))}
        </div>
        {count === 1 && (
          <div className="alone">
            <p>You're the only one here.</p>
            <button className="btn sm" onClick={async () => (await copy(link)) && setToast("Invite link copied.")}>
              <Icon name="copy" size={14} /> Copy invite link
            </button>
          </div>
        )}
        {m.reconnecting && <div className="banner">Reconnecting…</div>}
        {m.audioBlocked && (
          <button className="banner clickable" onClick={() => m.startAudio()}>
            🔇 Click to turn on meeting audio
          </button>
        )}
        {toast && <div className="toast">{toast}</div>}
      </main>

      {panel === "people" && <ParticipantsPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "chat" && <ChatPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "polls" && <PollsPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "qa" && <QaPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "rooms" && <BreakoutPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "ai" && <AiPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "captions" && <CaptionsPanel m={m} onClose={() => setPanel(null)} />}
      {panel === "info" && <InfoPanel m={m} link={link} onClose={() => setPanel(null)} />}

      <footer className="toolbar">
        <div className="tb-group">
          <TbButton label={me?.mic ? "Mute" : "Unmute"} icon={me?.mic ? "mic" : "micOff"} danger={!me?.mic} onClick={() => m.setMic(!me?.mic)} />
          <TbButton label={me?.cam ? "Stop video" : "Start video"} icon={me?.cam ? "cam" : "camOff"} danger={!me?.cam} onClick={() => m.setCam(!me?.cam)} />
        </div>
        <div className="tb-group center">
          <TbButton label={m.sharing ? "Stop share" : "Share"} icon="share" accent={m.sharing} onClick={() => m.toggleScreenShare()} />
          <TbButton label="People" icon="people" badge={waiting || count} badgeWarn={waiting > 0} onClick={() => togglePanel("people")} active={panel === "people"} />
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
                <button onClick={() => m.toggleHand()}>{me?.hand ? "Lower hand" : "✋ Raise hand"}</button>
              </div>
            )}
          </div>
          <TbButton label="Polls" icon="poll" dot={m.engageBadge.polls} onClick={() => togglePanel("polls")} active={panel === "polls"} />
          <TbButton label="Q&A" icon="qa" dot={m.engageBadge.questions} onClick={() => togglePanel("qa")} active={panel === "qa"} />
          {(m.canModerate || b?.open) && <TbButton label="Rooms" icon="rooms" onClick={() => togglePanel("rooms")} active={panel === "rooms"} />}
          <div className="menu-wrap">
            <TbButton label="More" icon="more" onClick={() => setMoreOpen(!moreOpen)} active={moreOpen} />
            {moreOpen && (
              <div className="menu up" onClick={() => setMoreOpen(false)}>
                <button onClick={() => togglePanel("ai")}>
                  <Icon name="ai" size={16} /> Klauz AI
                </button>
                <button onClick={() => togglePanel("captions")}>
                  <Icon name="cc" size={16} /> Captions & transcript
                </button>
                <button onClick={toggleRecord}>
                  <Icon name="record" size={16} /> {rec ? "Stop recording" : "Record to this device"}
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
                <button
                  className="danger"
                  onClick={async () => {
                    if (!confirm("End the meeting for everyone?")) return;
                    await finishRecording();
                    await m.host("end");
                    await m.leave(false);
                    m.phase = "ended";
                    onEnd();
                  }}
                >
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

  async function leaveNow() {
    await finishRecording();
    await m.leave();
  }
}

function TbButton({ label, icon, onClick, danger, accent, active, badge, badgeWarn, dot }: { label: string; icon: Parameters<typeof Icon>[0]["name"]; onClick: () => void; danger?: boolean; accent?: boolean; active?: boolean; badge?: number; badgeWarn?: boolean; dot?: boolean }) {
  return (
    <button className={`tb ${danger ? "danger" : ""} ${accent ? "accent" : ""} ${active ? "active" : ""}`} onClick={onClick}>
      <span className="tb-ic">
        <Icon name={icon} />
        {!!badge && <span className={`badge ${badgeWarn ? "warn" : ""}`}>{badge > 999 ? "999+" : badge}</span>}
        {dot && !badge && <span className="badge warn dot" />}
      </span>
      <span className="tb-label">{label}</span>
    </button>
  );
}

function InfoPanel({ m, link, onClose }: { m: Meeting; link: string; onClose: () => void }) {
  useMeeting(m);
  const [copied, setCopied] = useState("");
  const s = m.state;
  const invite = inviteText(s?.title ?? "KlauzMeet meeting", null, link, prettyId(m.meetingId), m.passcode || undefined);
  const [title, setTitle] = useState(s?.title ?? "");
  const host = m.allPeople().find((p) => p.role === "host");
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
            <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== s?.title && m.host("settings", { settings: { title: title.trim() } })} />
          </label>
        ) : (
          <h3>{s?.title}</h3>
        )}
        <dl className="info">
          <dt>Meeting ID</dt>
          <dd className="mono">{prettyId(m.meetingId)}</dd>
          {m.passcode && (
            <>
              <dt>Passcode</dt>
              <dd className="mono">{m.passcode}</dd>
            </>
          )}
          <dt>Host</dt>
          <dd>{host?.name ?? "Not here right now"}</dd>
          <dt>Your role</dt>
          <dd>{m.myRole === "host" ? "Host" : m.myRole === "cohost" ? "Co-host" : "Participant"}</dd>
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
          <a className="btn full" href={`mailto:?subject=${encodeURIComponent(s?.title ?? "KlauzMeet")}&body=${encodeURIComponent(invite)}`}>
            Send by email
          </a>
        </div>
        <ConnectionStats m={m} />
      </div>
    </aside>
  );
}

function ConnectionStats({ m }: { m: Meeting }) {
  const [, t] = useState(0);
  useEffect(() => {
    const i = setInterval(() => t((x) => x + 1), 2000);
    return () => clearInterval(i);
  }, []);
  const room = m.room;
  const subs = room ? [...room.remoteParticipants.values()].flatMap((p) => [...p.trackPublications.values()].filter((x) => x.isSubscribed)) : [];
  const video = subs.filter((x) => x.kind === "video").length;
  const audio = subs.filter((x) => x.kind === "audio").length;
  return (
    <details className="card">
      <summary>Connection: {m.connected ? (m.reconnecting ? "reconnecting" : "connected") : "offline"}</summary>
      <div className="small mono diag">
        <div>Quality: {room?.localParticipant.connectionQuality ?? "unknown"}</div>
        <div>
          Receiving: {video} video, {audio} audio streams
        </div>
        <div>
          Gallery: page {m.plan.page + 1}/{m.plan.pageCount}, {m.pageSize} per page
        </div>
        <div>Room: {m.roomName}</div>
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
  const title = m.state?.title ?? "KlauzMeet meeting";
  const hasContent = m.captions.length > 0 || m.chat.length > 0 || m.polls.length > 0 || m.questions.length > 0;
  const reason = m.phase === "removed" ? "You were removed from the meeting." : m.phase === "ended" ? "The meeting has ended." : "You left the meeting.";

  useEffect(() => {
    addHistory({ id: m.meetingId, title, at: new Date().toISOString() });
  }, [m, title]);

  const summarize = async () => {
    setBusy(true);
    setErr("");
    setSummary("");
    let text = "";
    try {
      await streamAi({ meetingId: m.meetingId, mode: "summary", context: record }, (c) => {
        text += c;
        setSummary(text);
      });
      addHistory({ id: m.meetingId, title, at: new Date().toISOString(), summary: text });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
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
              <Icon name="ai" size={16} /> {busy ? "Summarizing…" : "Summarize with Klauz AI"}
            </button>
          </div>
          {err && <p className="bad">{err}</p>}
          {summary && (
            <>
              <Markdown text={summary} />
              {!busy && (
                <button className="btn sm" onClick={() => downloadText("klauzmeet-summary.md", `# ${title}\n\n${summary}`)}>
                  Download summary
                </button>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
