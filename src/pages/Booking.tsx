import { useEffect, useMemo, useState } from "react";
import { generateSlots, hhmmToMinutes, minutesToHHMM, zonedDate, type BookingConfig } from "../lib/booking";
import { appBaseUrl, joinLink, prettyId } from "../lib/ids";
import { buildIcs, downloadText, googleCalendarUrl, inviteText } from "../lib/ics";
import { getProfile } from "../lib/storage";
import { callFn, ensureSession, supabase } from "../lib/backend";
import { useAuth } from "../lib/useAuth";
import { Icon, copy } from "../meeting/ui/common";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);

// ---------------- Host: set up a booking page ----------------

export function BookingSetup() {
  const { user, signedIn } = useAuth();
  const [slug, setSlug] = useState("");
  const [c, setC] = useState<BookingConfig | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [qLabel, setQLabel] = useState("");

  useEffect(() => {
    if (!supabase || !user) return;
    void (async () => {
      const { data } = await supabase.from("booking_pages").select("id,config").eq("owner_id", user.id).limit(1).maybeSingle();
      const name = getProfile().name || user.user_metadata?.display_name || "";
      if (data) {
        setSlug(data.id);
        setSaved(data.id);
        setC(data.config as BookingConfig);
      } else {
        setSlug(slugify(name) || `meet-${user.id.slice(0, 6)}`);
        setC({
          v: 1,
          title: "1-on-1 Call",
          hostName: name,
          durationMin: 30,
          days: [1, 2, 3, 4, 5],
          startMin: 9 * 60,
          endMin: 17 * 60,
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          rangeDays: 30,
          bufferMin: 10,
          noticeMin: 120,
          questions: [{ label: "What would you like to discuss?", required: true }],
        });
      }
    })();
  }, [user]);

  if (!supabase) return <div className="page narrow muted">KlauzMeet's server isn't connected yet.</div>;
  if (!user || !c)
    return (
      <div className="page narrow">
        <h1>Your booking page</h1>
        <p className="muted">Loading…</p>
        {!user && (
          <button className="btn" onClick={() => ensureSession()}>
            Continue as guest
          </button>
        )}
      </div>
    );

  const set = (patch: Partial<BookingConfig>) => setC({ ...c, ...patch });
  const link = saved ? `${appBaseUrl()}#/book/${saved}` : "";
  const valid = c.title.trim() && c.hostName.trim() && c.days.length && c.endMin > c.startMin && /^[a-z0-9-]{3,40}$/.test(slug);

  const save = async () => {
    setMsg(null);
    const { error } = await supabase!.from("booking_pages").upsert({ id: slug, owner_id: user.id, config: c, updated_at: new Date().toISOString() });
    if (error) return setMsg({ ok: false, text: error.code === "42501" || error.message.includes("policy") ? "That link name is taken. Try another." : error.message });
    if (saved && saved !== slug) await supabase!.from("booking_pages").delete().eq("id", saved);
    setSaved(slug);
    setMsg({ ok: true, text: "Saved. Your booking page is live." });
  };

  return (
    <div className="page narrow">
      <h1>Your booking page</h1>
      <p className="muted">Share one link and people pick a time that suits you. Each booking becomes a meeting in your list, with you as the host.</p>
      {!signedIn && (
        <p className="card small">
          You're a guest. Bookings will belong to this browser's guest session. <a href="#/account">Create a free account</a> to manage them from any device.
        </p>
      )}
      <div className="card stack">
        <h2>Details</h2>
        <label>
          Link name
          <div className="row gap-s">
            <span className="muted small">{appBaseUrl()}#/book/</span>
            <input value={slug} onChange={(e) => setSlug(slugify(e.target.value))} maxLength={40} />
          </div>
        </label>
        <label>
          What guests see
          <input value={c.title} onChange={(e) => set({ title: e.target.value })} maxLength={80} />
        </label>
        <label>
          Your name
          <input value={c.hostName} onChange={(e) => set({ hostName: e.target.value })} maxLength={60} />
        </label>
        <label>
          Duration
          <select value={c.durationMin} onChange={(e) => set({ durationMin: +e.target.value })}>
            {[15, 20, 30, 45, 60, 90].map((d) => (
              <option key={d} value={d}>
                {d} minutes
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="card stack">
        <h2>Availability</h2>
        <div className="days">
          {DAYS.map((d, i) => (
            <button key={d} type="button" className={`day ${c.days.includes(i) ? "on" : ""}`} onClick={() => set({ days: c.days.includes(i) ? c.days.filter((x) => x !== i) : [...c.days, i].sort() })}>
              {d}
            </button>
          ))}
        </div>
        <div className="row gap wrap">
          <label>
            From
            <input type="time" value={minutesToHHMM(c.startMin)} onChange={(e) => set({ startMin: hhmmToMinutes(e.target.value) })} />
          </label>
          <label>
            To
            <input type="time" value={minutesToHHMM(c.endMin)} onChange={(e) => set({ endMin: hhmmToMinutes(e.target.value) })} />
          </label>
          <label>
            Time zone
            <input value={c.tz} readOnly />
          </label>
        </div>
        <div className="row gap wrap">
          <label>
            Buffer after each call
            <select value={c.bufferMin} onChange={(e) => set({ bufferMin: +e.target.value })}>
              {[0, 5, 10, 15, 30].map((x) => (
                <option key={x} value={x}>
                  {x} min
                </option>
              ))}
            </select>
          </label>
          <label>
            Minimum notice
            <select value={c.noticeMin} onChange={(e) => set({ noticeMin: +e.target.value })}>
              {[
                [0, "None"],
                [60, "1 hour"],
                [120, "2 hours"],
                [720, "12 hours"],
                [1440, "24 hours"],
                [2880, "2 days"],
              ].map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Bookable up to
            <select value={c.rangeDays} onChange={(e) => set({ rangeDays: +e.target.value })}>
              {[7, 14, 30, 60, 90].map((x) => (
                <option key={x} value={x}>
                  {x} days ahead
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div className="card stack">
        <h2>Questions for guests</h2>
        {c.questions.map((q, i) => (
          <div key={i} className="row gap-s">
            <span className="grow">{q.label}</span>
            <label className="choice">
              <input type="checkbox" checked={q.required} onChange={() => set({ questions: c.questions.map((x, j) => (j === i ? { ...x, required: !x.required } : x)) })} />
              Required
            </label>
            <button className="icon-btn" onClick={() => set({ questions: c.questions.filter((_, j) => j !== i) })} aria-label="Remove question">
              <Icon name="close" size={16} />
            </button>
          </div>
        ))}
        <form
          className="row gap-s"
          onSubmit={(e) => {
            e.preventDefault();
            if (qLabel.trim()) set({ questions: [...c.questions, { label: qLabel.trim(), required: false }] });
            setQLabel("");
          }}
        >
          <input className="grow" value={qLabel} onChange={(e) => setQLabel(e.target.value)} placeholder="e.g. Phone number, website, main goal…" maxLength={120} />
          <button className="btn sm">Add</button>
        </form>
      </div>
      <div className="card stack">
        <button className="btn primary big" disabled={!valid} onClick={save}>
          {saved ? "Save changes" : "Publish booking page"}
        </button>
        {msg && <p className={msg.ok ? "ok" : "bad"}>{msg.text}</p>}
        {saved && (
          <>
            <input value={link} readOnly onFocus={(e) => e.target.select()} />
            <div className="row gap-s wrap">
              <button className="btn" onClick={() => copy(link).then((ok) => ok && setMsg({ ok: true, text: "Link copied." }))}>
                <Icon name="copy" size={16} /> Copy link
              </button>
              <a className="btn" href={link} target="_blank" rel="noopener noreferrer">
                Preview
              </a>
              <button
                className="btn"
                onClick={() =>
                  copy(`<iframe src="${link}" style="width:100%;min-height:720px;border:0" title="Book a time"></iframe>`).then((ok) => ok && setMsg({ ok: true, text: "Embed code copied." }))
                }
              >
                Copy embed code
              </button>
            </div>
            <p className="muted small">New bookings appear under My meetings.</p>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------- Guest: book a time ----------------

export function BookPage({ pageId }: { pageId: string }) {
  const [c, setC] = useState<BookingConfig | null | undefined>(undefined);
  const [slot, setSlot] = useState<number | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [name, setName] = useState(getProfile().name);
  const [email, setEmail] = useState("");
  const [answers, setAnswers] = useState<string[]>([]);
  const [booked, setBooked] = useState<{ meetingId: string; start: number; title: string; durationMin: number } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const guestTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  useEffect(() => {
    if (!supabase) return setC(null);
    void supabase
      .from("booking_pages")
      .select("config")
      .eq("id", pageId)
      .maybeSingle()
      .then(({ data }) => setC((data?.config as BookingConfig) ?? null));
  }, [pageId]);

  const slots = useMemo(() => (c ? generateSlots(c) : []), [c]);
  const byDay = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const t of slots) {
      const d = zonedDate(t, guestTz);
      const k = `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
      map.set(k, [...(map.get(k) ?? []), t]);
    }
    return map;
  }, [slots, guestTz]);

  if (c === undefined) return <div className="page narrow muted">Loading…</div>;
  if (!c)
    return (
      <div className="page narrow">
        <h1>This booking link doesn't work</h1>
        <p className="muted">Ask the person who sent it for a new link.</p>
      </div>
    );
  if (booked) return <Booked c={c} {...booked} />;

  const days = [...byDay.keys()];
  const curDay = day ?? days[0] ?? null;
  const fmtDay = (k: string) => new Date(k + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const ready = slot && name.trim() && c.questions.every((q, i) => !q.required || answers[i]?.trim());

  return (
    <div className="page narrow">
      <div className="book-head">
        <h1>{c.title}</h1>
        <p className="muted">
          with {c.hostName} · {c.durationMin} min · KlauzMeet video call
        </p>
      </div>
      {!slots.length && <p className="card">No times are available right now. Please check back later.</p>}
      {slots.length > 0 && (
        <div className="card stack">
          <h2>Pick a time</h2>
          <p className="muted small">Times shown in your time zone: {guestTz}</p>
          <div className="day-strip">
            {days.map((k) => (
              <button key={k} className={`day ${k === curDay ? "on" : ""}`} onClick={() => (setDay(k), setSlot(null))}>
                {fmtDay(k)}
              </button>
            ))}
          </div>
          <div className="slots">
            {(curDay ? byDay.get(curDay) ?? [] : []).map((t) => (
              <button key={t} className={`slot ${slot === t ? "on" : ""}`} onClick={() => setSlot(t)}>
                {new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </button>
            ))}
          </div>
        </div>
      )}
      {slot && (
        <form
          className="card stack"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready) return;
            setBusy(true);
            setErr("");
            try {
              const r = await callFn<{ meetingId: string; startsAt: string; title: string; durationMin: number }>("book", { pageId, slot, name, email, answers });
              setBooked({ meetingId: r.meetingId, start: new Date(r.startsAt).getTime(), title: r.title, durationMin: r.durationMin });
            } catch (e2) {
              setErr(e2 instanceof Error ? e2.message : "Couldn't book.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2>Your details</h2>
          <p>
            <strong>{new Date(slot).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}</strong>
          </p>
          <label>
            Your name *
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
          </label>
          <label>
            Email (optional)
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} />
          </label>
          {c.questions.map((q, i) => (
            <label key={i}>
              {q.label}
              {q.required && " *"}
              <input
                value={answers[i] ?? ""}
                required={q.required}
                maxLength={300}
                onChange={(e) => {
                  const a = [...answers];
                  a[i] = e.target.value;
                  setAnswers(a);
                }}
              />
            </label>
          ))}
          {err && <p className="bad">{err}</p>}
          <button className="btn primary big" disabled={!ready || busy}>
            {busy ? "Booking…" : "Book this time"}
          </button>
        </form>
      )}
    </div>
  );
}

function Booked({ c, meetingId, start, title, durationMin }: { c: BookingConfig; meetingId: string; start: number; title: string; durationMin: number }) {
  const url = joinLink(meetingId);
  const desc = inviteText(title, new Date(start), url, prettyId(meetingId));
  const inv = { uid: meetingId, title, start: new Date(start), durationMin, description: desc, url, organizerName: c.hostName, remindersMin: [1440, 60] };
  return (
    <div className="page narrow">
      <h1>You're booked ✅</h1>
      <section className="card stack">
        <p>
          <strong>{new Date(start).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}</strong> with {c.hostName}
        </p>
        <p className="muted">{c.hostName} can see your booking in KlauzMeet. Add it to your calendar so you don't forget:</p>
        <div className="row gap-s wrap">
          <button className="btn primary" onClick={() => downloadText("klauzmeet-booking.ics", buildIcs(inv), "text/calendar")}>
            <Icon name="calendar" size={16} /> Download calendar invite
          </button>
          <a className="btn" href={googleCalendarUrl(inv)} target="_blank" rel="noopener noreferrer">
            Google Calendar
          </a>
        </div>
        <p className="muted small">Your calendar will remind you 1 day and 1 hour before. At the time of the call, open:</p>
        <input value={url} readOnly onFocus={(e) => e.target.select()} />
      </section>
    </div>
  );
}
