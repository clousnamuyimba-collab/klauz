import { useEffect, useState } from "react";
import { customRelays, deleteMeeting, getMeetings, getProfile, saveMeeting, type ScheduledMeeting } from "../lib/storage";
import { joinLink, prettyId, randomCode } from "../lib/ids";
import { buildIcs, downloadText, googleCalendarUrl, inviteText } from "../lib/ics";
import { newRoomId } from "./Home";
import { Icon, copy } from "../meeting/ui/common";
import { Toggle } from "../meeting/ui/PeoplePanels";

const pad = (n: number) => String(n).padStart(2, "0");
function localInputValue(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function meetingHref(m: ScheduledMeeting) {
  const q = new URLSearchParams({ ...(m.passcode ? { pwd: m.passcode } : {}), ...(m.waitingRoom ? { wr: "1" } : {}), title: m.title });
  return `#/j/${encodeURIComponent(m.id)}?${q}`;
}
export function shareLink(m: ScheduledMeeting) {
  const base = joinLink(m.id, m.passcode, customRelays());
  return m.waitingRoom ? `${base}${base.includes("?") ? "&" : "?"}wr=1` : base;
}

function invite(m: ScheduledMeeting) {
  const url = shareLink(m);
  return {
    uid: m.id.split("~")[0],
    title: m.title,
    start: new Date(m.start),
    durationMin: m.durationMin,
    description: inviteText(m.title, new Date(m.start), url, prettyId(m.id), m.passcode),
    url,
    organizerName: getProfile().name || undefined,
    remindersMin: [1440, 60],
  };
}

export function SchedulePage() {
  const start = new Date(Date.now() + 60 * 60_000);
  start.setMinutes(start.getMinutes() < 30 ? 30 : 60, 0, 0);
  const [title, setTitle] = useState(getProfile().name ? `${getProfile().name}'s meeting` : "Team meeting");
  const [when, setWhen] = useState(localInputValue(start));
  const [dur, setDur] = useState(30);
  const [usePass, setUsePass] = useState(true);
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [created, setCreated] = useState<ScheduledMeeting | null>(null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const m: ScheduledMeeting = {
      id: await newRoomId(),
      title: title.trim() || "KlauzMeet meeting",
      start: new Date(when).toISOString(),
      durationMin: dur,
      passcode: usePass ? randomCode(12) : "",
      waitingRoom,
      createdAt: new Date().toISOString(),
    };
    saveMeeting(m);
    setCreated(m);
  };

  if (created) return <Created m={created} onAnother={() => setCreated(null)} />;

  return (
    <div className="page narrow">
      <h1>Schedule a meeting</h1>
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
              {[15, 30, 45, 60, 90, 120, 180].map((d) => (
                <option key={d} value={d}>
                  {d < 60 ? `${d} min` : `${d / 60} h`}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Toggle label="Require a passcode" on={usePass} onChange={() => setUsePass(!usePass)} />
        <Toggle label="Waiting room (you admit people)" on={waitingRoom} onChange={() => setWaitingRoom(!waitingRoom)} />
        <p className="muted small">
          You'll be the host of this meeting from this browser. Guests can't start it without you if the waiting room is on.
        </p>
        <button className="btn primary big">Schedule</button>
      </form>
    </div>
  );
}

function Created({ m, onAnother }: { m: ScheduledMeeting; onAnother: () => void }) {
  const [copied, setCopied] = useState("");
  const inv = invite(m);
  return (
    <div className="page narrow">
      <h1>Meeting scheduled 🎉</h1>
      <section className="card stack">
        <h2>{m.title}</h2>
        <p className="muted">
          {new Date(m.start).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })} · {m.durationMin} min
        </p>
        <dl className="info">
          <dt>Meeting ID</dt>
          <dd className="mono">{prettyId(m.id)}</dd>
          {m.passcode && (
            <>
              <dt>Passcode</dt>
              <dd className="mono">{m.passcode}</dd>
            </>
          )}
        </dl>
        <pre className="invite">{inv.description}</pre>
        <div className="row gap-s wrap">
          <button className="btn primary" onClick={async () => (await copy(inv.description)) && setCopied("inv")}>
            <Icon name="copy" size={16} /> {copied === "inv" ? "Copied" : "Copy invitation"}
          </button>
          <button className="btn" onClick={() => downloadText(`${m.title.replace(/[^\w -]/g, "")}.ics`, buildIcs(inv), "text/calendar")}>
            <Icon name="calendar" size={16} /> Download calendar invite (.ics)
          </button>
          <a className="btn" href={googleCalendarUrl(inv)} target="_blank" rel="noopener noreferrer">
            Add to Google Calendar
          </a>
          <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(inv.description)}`} target="_blank" rel="noopener noreferrer">
            WhatsApp
          </a>
          <a className="btn" href={`mailto:?subject=${encodeURIComponent(m.title)}&body=${encodeURIComponent(inv.description)}`}>
            Email
          </a>
        </div>
        <p className="muted small">The calendar invite includes reminders 1 day and 1 hour before.</p>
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
  const [list, setList] = useState<ScheduledMeeting[]>([]);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    setList(getMeetings());
  }, []);
  const now = Date.now();
  const upcoming = list.filter((m) => new Date(m.start).getTime() + m.durationMin * 60_000 > now);
  const past = list.filter((m) => !upcoming.includes(m)).reverse();
  const Row = ({ m }: { m: ScheduledMeeting }) => (
    <section className="card row between wrap">
      <div>
        <strong>{m.title}</strong>
        <div className="muted small">
          {new Date(m.start).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {m.durationMin} min · ID {prettyId(m.id)}
        </div>
      </div>
      <div className="row gap-s">
        <a className="btn sm primary" href={meetingHref(m)}>
          Start
        </a>
        <button className="btn sm" onClick={async () => (await copy(invite(m).description)) && setCopied(m.id)}>
          {copied === m.id ? "Copied" : "Copy invite"}
        </button>
        <button className="btn sm" onClick={() => downloadText(`${m.title.replace(/[^\w -]/g, "")}.ics`, buildIcs(invite(m)), "text/calendar")}>
          .ics
        </button>
        <button
          className="btn sm ghost"
          onClick={() => {
            if (!confirm("Delete this meeting from your list?")) return;
            deleteMeeting(m.id);
            setList(getMeetings());
          }}
        >
          Delete
        </button>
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
      {list.length === 0 && <p className="muted">No scheduled meetings yet.</p>}
      {upcoming.length > 0 && <h2>Upcoming</h2>}
      {upcoming.map((m) => (
        <Row key={m.id} m={m} />
      ))}
      {past.length > 0 && <h2>Past</h2>}
      {past.map((m) => (
        <Row key={m.id} m={m} />
      ))}
      <p className="muted small">Your meetings are saved in this browser only.</p>
    </div>
  );
}
