import { useEffect, useState } from "react";
import { getProfile } from "../lib/storage";
import { joinLink, prettyId } from "../lib/ids";
import { buildIcs, downloadText, googleCalendarUrl, inviteText } from "../lib/ics";
import { createMeeting, deleteMeeting, listMyMeetings, type MeetingSummary } from "../lib/meetings";
import { useAuth } from "../lib/useAuth";
import { Icon, copy } from "../meeting/ui/common";
import { Toggle } from "../components/ui";

const pad = (n: number) => String(n).padStart(2, "0");
const localInputValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const meetingHref = (m: { id: string; passcode: string | null }) => `#/j/${m.id}${m.passcode ? `?pwd=${encodeURIComponent(m.passcode)}` : ""}`;

function invite(m: MeetingSummary) {
  const url = joinLink(m.id, m.passcode);
  const start = new Date(m.starts_at ?? Date.now());
  return {
    uid: m.id,
    title: m.title,
    start,
    durationMin: m.duration_min,
    description: inviteText(m.title, start, url, prettyId(m.id), m.passcode ?? undefined),
    url,
    organizerName: getProfile().name || undefined,
    remindersMin: [1440, 60],
  };
}

function GuestNote() {
  const { user, signedIn } = useAuth();
  if (signedIn || !user) return null;
  return (
    <p className="card small">
      You're using KlauzMeet as a guest, and you'll host this meeting from this browser. <a href="#/account">Create a free account</a> to host it from any
      device.
    </p>
  );
}

export function SchedulePage() {
  const start = new Date(Date.now() + 60 * 60_000);
  start.setMinutes(start.getMinutes() < 30 ? 30 : 60, 0, 0);
  const [title, setTitle] = useState(getProfile().name ? `${getProfile().name}'s meeting` : "Team meeting");
  const [when, setWhen] = useState(localInputValue(start));
  const [dur, setDur] = useState(60);
  const [usePass, setUsePass] = useState(true);
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [created, setCreated] = useState<MeetingSummary | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      setCreated(await createMeeting({ title, startsAt: new Date(when), durationMin: dur, passcode: usePass, waitingRoom }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't schedule.");
    } finally {
      setBusy(false);
    }
  };

  if (created) return <Created m={created} onAnother={() => setCreated(null)} />;
  return (
    <div className="page narrow">
      <h1>Schedule a meeting</h1>
      <GuestNote />
      <form className="card stack" onSubmit={create}>
        <label>
          Topic
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required />
        </label>
        <div className="row gap wrap">
          <label className="grow">
            When ({Intl.DateTimeFormat().resolvedOptions().timeZone})
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required />
          </label>
          <label>
            Duration
            <select value={dur} onChange={(e) => setDur(+e.target.value)}>
              {[15, 30, 45, 60, 90, 120, 180, 240].map((d) => (
                <option key={d} value={d}>
                  {d < 60 ? `${d} min` : `${d / 60} h`}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Toggle label="Require a passcode" on={usePass} onChange={() => setUsePass(!usePass)} />
        <Toggle label="Waiting room (you admit people)" on={waitingRoom} onChange={() => setWaitingRoom(!waitingRoom)} />
        {err && <p className="bad">{err}</p>}
        <button className="btn primary big" disabled={busy}>
          {busy ? "Scheduling…" : "Schedule"}
        </button>
      </form>
    </div>
  );
}

function Created({ m, onAnother }: { m: MeetingSummary; onAnother: () => void }) {
  const [copied, setCopied] = useState(false);
  const inv = invite(m);
  return (
    <div className="page narrow">
      <h1>Meeting scheduled 🎉</h1>
      <section className="card stack">
        <h2>{m.title}</h2>
        <p className="muted">
          {new Date(m.starts_at!).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })} · {m.duration_min} min
        </p>
        <pre className="invite">{inv.description}</pre>
        <div className="row gap-s wrap">
          <button className="btn primary" onClick={async () => setCopied(await copy(inv.description))}>
            <Icon name="copy" size={16} /> {copied ? "Copied" : "Copy invitation"}
          </button>
          <button className="btn" onClick={() => downloadText(`${m.title.replace(/[^\w -]/g, "")}.ics`, buildIcs(inv), "text/calendar")}>
            <Icon name="calendar" size={16} /> Calendar invite (.ics)
          </button>
          <a className="btn" href={googleCalendarUrl(inv)} target="_blank" rel="noopener noreferrer">
            Google Calendar
          </a>
          <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(inv.description)}`} target="_blank" rel="noopener noreferrer">
            WhatsApp
          </a>
          <a className="btn" href={`mailto:?subject=${encodeURIComponent(m.title)}&body=${encodeURIComponent(inv.description)}`}>
            Email
          </a>
        </div>
        <p className="muted small">The calendar invite reminds people 1 day and 1 hour before.</p>
      </section>
      <div className="row gap-s">
        <a className="btn primary" href={meetingHref(m)}>
          Start now
        </a>
        <a className="btn" href="#/meetings">
          My meetings
        </a>
        <button className="btn ghost" onClick={onAnother}>
          Schedule another
        </button>
      </div>
    </div>
  );
}

export function MeetingsPage() {
  const { user } = useAuth();
  const [list, setList] = useState<MeetingSummary[] | null>(null);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState("");
  const load = () =>
    listMyMeetings()
      .then(setList)
      .catch((e) => setErr(e.message));
  useEffect(() => {
    void load();
  }, [user?.id]);
  const now = Date.now();
  const all = list ?? [];
  const upcoming = all.filter((m) => !m.ended_at && (!m.starts_at || new Date(m.starts_at).getTime() + m.duration_min * 60_000 > now));
  const past = all.filter((m) => !upcoming.includes(m)).reverse();
  const Row = ({ m }: { m: MeetingSummary }) => (
    <section className="card row between wrap">
      <div>
        <strong>{m.title}</strong>
        {user && m.host_id !== user.id && <span className="tag">Co-host</span>}
        <div className="muted small">
          {m.starts_at ? new Date(m.starts_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Instant meeting"} · ID {prettyId(m.id)}
        </div>
      </div>
      <div className="row gap-s">
        <a className="btn sm primary" href={meetingHref(m)}>
          Start
        </a>
        <button className="btn sm" onClick={async () => (await copy(invite(m).description)) && setCopied(m.id)}>
          {copied === m.id ? "Copied" : "Copy invite"}
        </button>
        {m.starts_at && (
          <button className="btn sm" onClick={() => downloadText(`${m.title.replace(/[^\w -]/g, "")}.ics`, buildIcs(invite(m)), "text/calendar")}>
            .ics
          </button>
        )}
        {user && m.host_id === user.id && (
          <button
            className="btn sm ghost"
            onClick={async () => {
              if (!confirm("Delete this meeting?")) return;
              await deleteMeeting(m.id).catch((e) => setErr(e.message));
              void load();
            }}
          >
            Delete
          </button>
        )}
      </div>
    </section>
  );
  return (
    <div className="page narrow">
      <div className="row between">
        <h1>My meetings</h1>
        <a className="btn primary" href="#/schedule">
          <Icon name="plus" size={16} /> Schedule
        </a>
      </div>
      <GuestNote />
      {err && <p className="bad">{err}</p>}
      {list === null && !err && <p className="muted">Loading…</p>}
      {list?.length === 0 && <p className="muted">No meetings yet.</p>}
      {upcoming.length > 0 && <h2>Upcoming</h2>}
      {upcoming.map((m) => (
        <Row key={m.id} m={m} />
      ))}
      {past.length > 0 && <h2>Past</h2>}
      {past.slice(0, 50).map((m) => (
        <Row key={m.id} m={m} />
      ))}
    </div>
  );
}
