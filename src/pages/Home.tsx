import { useEffect, useState } from "react";
import { getHistory, getMeetings, getProfile, getSettings, type ScheduledMeeting } from "../lib/storage";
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
    // Every meeting gets a strong passcode in its link, which also encrypts how browsers find each other.
    const q = new URLSearchParams({ pwd: randomCode(12), title: name ? `${name}'s meeting` : "Instant meeting", ...(getSettings().waitingRoomByDefault ? { wr: "1" } : {}) });
    location.hash = `#/j/${encodeURIComponent(id)}?${q}`;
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
            Experience the endless power of video conferencing
          </h1>
          <p className="lead">
            Powered by AI: KlauzMeet AI, built by a team of experts, catches you up if you arrive late, pulls out the action items and writes
            the summary when you're done, while live captions put every word on screen. It's free, with no sign-up, no download and
            no time limit, and your call travels straight between the people in it, encrypted end to end.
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
          ["ai", "KlauzMeet AI", "Catch up, list action items and get a summary, powered by AI."],
          ["cam", "Gallery & speakers", "Pages of up to 25 faces, or follow whoever is talking. Pin and spotlight anyone."],
          ["share", "Present smoothly", "Share a tab, window or screen with sound, switch tabs on the fly, and keep your audience in view."],
          ["shield", "Anyone can host", "Waiting room, passcodes, lock, mute all and remove. Make others hosts, and host from your phone."],
          ["poll", "Polls & quizzes", "Quick votes and graded quizzes, with results you can share."],
          ["qa", "Q&A", "Questions with upvotes, answered live or in writing."],
          ["rooms", "Breakout rooms", "Split up automatically or by choice, with timers, and speak to every room at once."],
          ["notes", "Shared notes", "One page the whole group types into together, plus chat that's kept for each meeting."],
          ["cc", "Live captions", "Words on screen as people speak, with a transcript to download."],
          ["record", "Recording", "Saved straight to your device as MP4, with an audio file for each voice if you want it."],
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
