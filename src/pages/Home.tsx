import { useEffect, useState } from "react";
import { getHistory, getProfile } from "../lib/storage";
import { parseJoinInput, prettyId } from "../lib/ids";
import { backendConfigured } from "../lib/backend";
import { createMeeting, listMyMeetings, type MeetingSummary } from "../lib/meetings";
import { Icon } from "../meeting/ui/common";
import { Markdown } from "../components/ui";
import { meetingHref } from "./Schedule";

export function Home() {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [upcoming, setUpcoming] = useState<MeetingSummary[]>([]);
  const history = getHistory().slice(0, 5);

  useEffect(() => {
    if (!backendConfigured) return;
    const now = Date.now();
    listMyMeetings()
      .then((all) => setUpcoming(all.filter((m) => m.starts_at && new Date(m.starts_at).getTime() + m.duration_min * 60_000 > now).slice(0, 4)))
      .catch(() => {});
  }, []);

  const startNow = async () => {
    setBusy(true);
    setErr("");
    try {
      const name = getProfile().name;
      const m = await createMeeting({ title: name ? `${name}'s meeting` : "Instant meeting" });
      location.hash = `#/j/${m.id}`;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start a meeting.");
    } finally {
      setBusy(false);
    }
  };
  const join = (e: React.FormEvent) => {
    e.preventDefault();
    const p = parseJoinInput(code);
    if (!p) return setErr("Paste the invite link or the 10-character meeting ID.");
    location.hash = `#/j/${p.meetingId}${p.passcode ? `?pwd=${encodeURIComponent(p.passcode)}` : ""}`;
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
            Free to join, nothing to download. Meetings of up to 1,000 people with screen sharing, chat, polls, Q&A, breakout rooms, recording and
            Klauz AI notes. Anyone can start a meeting and be the host.
          </p>
        </div>
        <div className="hero-actions">
          <button className="tile-action primary" onClick={startNow} disabled={busy}>
            <Icon name="cam" size={28} />
            <span>{busy ? "Starting…" : "New meeting"}</span>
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
            <label htmlFor="join">Join a meeting</label>
            <div className="row gap-s">
              <input id="join" value={code} onChange={(e) => (setCode(e.target.value), setErr(""))} placeholder="Invite link or meeting ID" />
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
              <a key={m.id} className="card link-card" href={meetingHref(m)}>
                <strong>{m.title}</strong>
                <span className="muted">{new Date(m.starts_at!).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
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
                <a href={`#/j/${h.id}`} className="small">
                  Open this meeting again
                </a>
              </details>
            ))}
          </div>
        </section>
      )}

      <section className="features">
        {[
          ["people", "Up to 1,000 people", "Paginated gallery and active-speaker view. Everyone hears everyone, video loads only for what's on screen."],
          ["share", "Screen sharing", "Share a window, tab or whole screen, with computer sound."],
          ["shield", "Real host controls", "Waiting room, lock, mute all, remove, co-hosts, hand over host. Enforced by the server."],
          ["poll", "Polls & quizzes", "Live polls and graded quizzes, results shared when you choose."],
          ["qa", "Moderated Q&A", "Upvotes, answer live or in writing, private answers."],
          ["rooms", "Breakout rooms", "Up to 50 rooms, automatic or self-select, timers and broadcasts."],
          ["cc", "Live captions", "Shared transcript you can download."],
          ["ai", "Klauz AI", "Catch me up, action items, live notes and summaries. Works out of the box."],
          ["record", "Recording", "Save the meeting to your device."],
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
