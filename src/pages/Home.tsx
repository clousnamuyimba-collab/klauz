import { useEffect, useState } from "react";
import { getHistory, getMeetings, getProfile, type ScheduledMeeting } from "../lib/storage";
import { joinLink, parseJoinInput, prettyId, randomCode, roomIdFor } from "../lib/ids";
import { getMyUserId } from "../meeting/identity";
import { Icon } from "../meeting/ui/common";
import { Markdown } from "../meeting/ui/AiPanels";

export async function newRoomId() {
  return roomIdFor(randomCode(10), await getMyUserId());
}

export function Home() {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [upcoming, setUpcoming] = useState<ScheduledMeeting[]>([]);
  const name = getProfile().name;
  const history = getHistory().slice(0, 5);

  useEffect(() => {
    const now = Date.now();
    setUpcoming(getMeetings().filter((m) => new Date(m.start).getTime() + m.durationMin * 60_000 > now).slice(0, 4));
  }, []);

  const startNow = async () => {
    const id = await newRoomId();
    location.hash = `#/j/${encodeURIComponent(id)}?title=${encodeURIComponent(name ? `${name}'s meeting` : "Instant meeting")}`;
  };
  const join = (e: React.FormEvent) => {
    e.preventDefault();
    const p = parseJoinInput(code);
    if (!p) return setErr("Paste the full invite link you were sent.");
    const qs = new URLSearchParams({ ...(p.passcode ? { pwd: p.passcode } : {}), ...(p.relays ? { r: p.relays } : {}) }).toString();
    location.hash = `#/j/${encodeURIComponent(p.roomId)}${qs ? "?" + qs : ""}`;
  };

  return (
    <div className="page">
      <section className="hero">
        <div>
          <h1>
            <span className="grad">KlauzMeet</span>
            <br />
            Video meetings, right in your browser.
          </h1>
          <p className="lead">
            KlauzMeet is free. There's no sign-up and nothing to download. Calls go straight between the people in them,
            with screen sharing, chat, polls, Q&A, breakout rooms, recording and AI notes built in.
          </p>
        </div>
        <div className="hero-actions">
          <button className="tile-action primary" onClick={startNow}>
            <Icon name="cam" size={28} />
            <span>New meeting</span>
            <small>Start one now</small>
          </button>
          <a className="tile-action" href="#/schedule">
            <Icon name="calendar" size={28} />
            <span>Schedule</span>
            <small>Plan one for later</small>
          </a>
          <a className="tile-action" href="#/booking">
            <Icon name="link" size={28} />
            <span>Booking page</span>
            <small>Let people book you</small>
          </a>
          <form className="join-box" onSubmit={join}>
            <label htmlFor="join">Join with an invite link</label>
            <div className="row gap-s">
              <input id="join" value={code} onChange={(e) => (setCode(e.target.value), setErr(""))} placeholder="Paste invite link" />
              <button className="btn primary">Join</button>
            </div>
            {err && <p className="bad small">{err}</p>}
          </form>
        </div>
      </section>

      {upcoming.length > 0 && (
        <section>
          <div className="row between">
            <h2>Upcoming</h2>
            <a href="#/meetings">All meetings →</a>
          </div>
          <div className="cards">
            {upcoming.map((m) => (
              <a key={m.id} className="card link-card" href={`#/j/${encodeURIComponent(m.id)}?${new URLSearchParams({ ...(m.passcode ? { pwd: m.passcode } : {}), ...(m.waitingRoom ? { wr: "1" } : {}), title: m.title })}`}>
                <strong>{m.title}</strong>
                <span className="muted">{new Date(m.start).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                <span className="muted small">ID {prettyId(m.id)}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      {history.length > 0 && (
        <section>
          <h2>Recent</h2>
          <div className="stack">
            {history.map((h) => (
              <details key={h.at} className="card">
                <summary>
                  <strong>{h.title}</strong> <span className="muted">· {new Date(h.at).toLocaleString()}</span>
                </summary>
                {h.summary ? <Markdown text={h.summary} /> : <p className="muted">No AI summary saved for this meeting.</p>}
                <a href={joinLink(h.id)} className="small">
                  Open this meeting again
                </a>
              </details>
            ))}
          </div>
        </section>
      )}

      <section className="features">
        {[
          ["cam", "HD video & speaker view", "Gallery or speaker layout, pin and spotlight, live speaking indicator."],
          ["share", "Screen sharing", "Share a window, tab or whole screen, with computer sound."],
          ["shield", "Host controls", "Waiting room, passcodes, lock, mute all, remove, co-hosts, suspend activities."],
          ["poll", "Polls & quizzes", "Live polls, graded quizzes, shared results."],
          ["qa", "Moderated Q&A", "Upvotes, answer live or in writing, private answers."],
          ["rooms", "Breakout rooms", "Auto, manual or self-select, with timers and broadcast."],
          ["cc", "Live captions", "Shared, searchable transcript you can download."],
          ["ai", "KlauzMeet AI", "Catch me up, action items and summaries, powered by Claude."],
          ["record", "Recording", "Save the whole meeting to your device."],
        ].map(([ic, t, d]) => (
          <div key={t} className="feature">
            <Icon name={ic as "cam"} size={22} />
            <h3>{t}</h3>
            <p className="muted">{d}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
