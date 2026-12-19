import { useEffect, useMemo, useState } from "react";
import {
  decodeBooking,
  encodeBooking,
  generateSlots,
  hhmmToMinutes,
  minutesToHHMM,
  zonedDate,
  type BookingConfig,
} from "../lib/booking";
import { appBaseUrl, joinLink, prettyId, randomCode, roomIdFor } from "../lib/ids";
import { buildIcs, downloadText, googleCalendarUrl, inviteText } from "../lib/ics";
import { customRelays, getProfile } from "../lib/storage";
import { getHostIdentity, getMyUserId } from "../meeting/identity";
import { compactPubOf, signText, verifyText } from "../lib/signing";
import { Icon, copy } from "../meeting/ui/common";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SAVED = "klauz.booking";

// ---------------- Host: set up a booking page ----------------

export function BookingSetup() {
  const [c, setC] = useState<BookingConfig | null>(null);
  const [copied, setCopied] = useState(false);
  const [qLabel, setQLabel] = useState("");

  useEffect(() => {
    void getMyUserId().then((uid) => {
      let saved: BookingConfig | null = null;
      try {
        saved = JSON.parse(localStorage.getItem(SAVED) ?? "null");
      } catch {
        /* ignore */
      }
      setC({
        v: 1,
        title: "1-on-1 Call",
        hostName: getProfile().name || "",
        hostEmail: "",
        hostWhatsApp: "",
        durationMin: 30,
        days: [1, 2, 3, 4, 5],
        startMin: 9 * 60,
        endMin: 17 * 60,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        rangeDays: 30,
        bufferMin: 10,
        noticeMin: 120,
        questions: [{ label: "What would you like to discuss?", required: true }],
        ...(saved ?? {}),
        hostUserId: uid, // always this browser's host key
        relays: customRelays(),
      });
    });
  }, []);

  useEffect(() => {
    if (c) localStorage.setItem(SAVED, JSON.stringify(c));
  }, [c]);

  // The link is signed with the host key, so nobody can change it and pass it off as yours.
  const [signedLink, setSignedLink] = useState("");
  useEffect(() => {
    if (!c) return;
    let live = true;
    void (async () => {
      const id = await getHostIdentity();
      const payload = encodeBooking({ ...c, pub: compactPubOf(id) });
      const sig = await signText(id, payload);
      if (live) setSignedLink(`${appBaseUrl()}#/book/${payload}~${sig}`);
    })();
    return () => {
      live = false;
    };
  }, [c]);

  if (!c) return <div className="page narrow muted">Loading…</div>;
  const set = (patch: Partial<BookingConfig>) => setC({ ...c, ...patch });
  const link = signedLink || "…";
  const valid = c.title.trim() && c.hostName.trim() && c.days.length && c.endMin > c.startMin && (c.hostEmail || c.hostWhatsApp);

  return (
    <div className="page narrow">
      <h1>Your booking page</h1>
      <p className="muted">
        Share one link and people can pick a time that suits you. Each booking gets its own meeting, and you're automatically its host.
      </p>
      <div className="card stack">
        <h2>Details</h2>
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
        <h2>Where should bookings be sent?</h2>
        <p className="muted small">KlauzMeet has no server, so the guest sends you their booking with one tap. Add at least one.</p>
        <div className="row gap wrap">
          <label className="grow">
            Email
            <input type="email" value={c.hostEmail} onChange={(e) => set({ hostEmail: e.target.value.trim() })} placeholder="you@example.com" />
          </label>
          <label className="grow">
            WhatsApp number (with country code)
            <input value={c.hostWhatsApp} onChange={(e) => set({ hostWhatsApp: e.target.value.replace(/[^\d]/g, "") })} placeholder="256700123456" inputMode="tel" />
          </label>
        </div>
      </div>

      <div className="card stack">
        <h2>Availability</h2>
        <div className="days">
          {DAYS.map((d, i) => (
            <button
              key={d}
              type="button"
              className={`day ${c.days.includes(i) ? "on" : ""}`}
              onClick={() => set({ days: c.days.includes(i) ? c.days.filter((x) => x !== i) : [...c.days, i].sort() })}
            >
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
        <h2>Your link</h2>
        {!valid && <p className="bad small">Add your name, at least one day, and an email or WhatsApp number.</p>}
        <input value={link} readOnly onFocus={(e) => e.target.select()} />
        <div className="row gap-s wrap">
          <button className="btn primary" disabled={!valid} onClick={async () => setCopied(await copy(link))}>
            <Icon name="copy" size={16} /> {copied ? "Copied" : "Copy link"}
          </button>
          <a className="btn" href={valid ? link : undefined} target="_blank" rel="noopener noreferrer">
            Preview
          </a>
          <button
            className="btn"
            disabled={!valid}
            onClick={() =>
              copy(`<iframe src="${link}" style="width:100%;min-height:720px;border:0" title="Book a time"></iframe>`).then(
                (ok) => ok && alert("Embed code copied. Paste it into your website's HTML."),
              )
            }
          >
            Copy embed code
          </button>
        </div>
        <p className="muted small">If you change your settings, copy the link again. Old links keep the old settings.</p>
      </div>
    </div>
  );
}

// ---------------- Guest: book a time ----------------

export function BookPage({ encoded }: { encoded: string }) {
  const [payload, sig] = encoded.split("~");
  const c = useMemo(() => decodeBooking(payload), [payload]);
  // "ok": signed by the host; "bad": changed after signing; "unsigned": older link
  const [trust, setTrust] = useState<"checking" | "ok" | "bad" | "unsigned">("checking");
  useEffect(() => {
    if (!c) return;
    if (!sig || !c.pub) return setTrust("unsigned");
    void verifyText(c.hostUserId, c.pub, payload, sig).then((ok) => setTrust(ok ? "ok" : "bad"));
  }, [c, payload, sig]);
  const [slot, setSlot] = useState<number | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [name, setName] = useState(getProfile().name);
  const [email, setEmail] = useState("");
  const [answers, setAnswers] = useState<string[]>([]);
  const [booked, setBooked] = useState<{ roomId: string; start: number } | null>(null);
  const guestTz = Intl.DateTimeFormat().resolvedOptions().timeZone;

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

  if (!c) return <div className="page narrow"><h1>This booking link doesn't work</h1><p className="muted">Ask the person who sent it for a new link.</p></div>;

  if (trust === "bad")
    return (
      <div className="page narrow stack">
        <h1>⚠️ This booking page has been changed</h1>
        <p>Someone altered this link after it was created, so it can't be trusted. Don't book through it. Ask the person you want to meet for their link again.</p>
      </div>
    );

  if (booked) return <Booked c={c} roomId={booked.roomId} start={booked.start} name={name} email={email} answers={answers} />;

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
        {trust === "ok" && <p className="ok small">🛡️ Verified: this booking page is signed by its host and hasn't been changed.</p>}
        {trust === "unsigned" && (
          <p className="warn small">This booking link was made by an older version of KlauzMeet and can't be verified. If anything looks wrong, ask the host for a new link.</p>
        )}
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
            setBooked({ roomId: roomIdFor(randomCode(10), c.hostUserId), start: slot });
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
          <button className="btn primary big" disabled={!ready}>
            Book this time
          </button>
        </form>
      )}
    </div>
  );
}

function Booked({ c, roomId, start, name, email, answers }: { c: BookingConfig; roomId: string; start: number; name: string; email: string; answers: string[] }) {
  const url = joinLink(roomId, undefined, c.relays ?? []);
  const title = `${c.title}: ${c.hostName} & ${name}`;
  const desc = inviteText(title, new Date(start), url, prettyId(roomId));
  const inv = { uid: roomId.split("~")[0], title, start: new Date(start), durationMin: c.durationMin, description: desc, url, organizerName: c.hostName, remindersMin: [1440, 60] };
  const details = [
    `New booking: ${c.title}`,
    `When: ${new Date(start).toUTCString()} (${new Date(start).toLocaleString()} for the guest)`,
    `Guest: ${name}${email ? ` <${email}>` : ""}`,
    ...c.questions.map((q, i) => `${q.label}: ${answers[i] || "-"}`),
    ``,
    `Meeting link (you'll be the host): ${url}`,
  ].join("\n");
  const [sent, setSent] = useState(false);
  return (
    <div className="page narrow">
      <h1>One more step: send your booking ✅</h1>
      <section className="card stack">
        <p>
          <strong>{new Date(start).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}</strong> with {c.hostName}
        </p>
        <p className="muted">Send this booking to {c.hostName} so they know you're coming:</p>
        <div className="row gap-s wrap">
          {c.hostWhatsApp && (
            <a className="btn primary" href={`https://wa.me/${c.hostWhatsApp}?text=${encodeURIComponent(details)}`} target="_blank" rel="noopener noreferrer" onClick={() => setSent(true)}>
              Send on WhatsApp
            </a>
          )}
          {c.hostEmail && (
            <a className={`btn ${c.hostWhatsApp ? "" : "primary"}`} href={`mailto:${c.hostEmail}?subject=${encodeURIComponent(`Booking: ${title}`)}&body=${encodeURIComponent(details)}`} onClick={() => setSent(true)}>
              Send by email
            </a>
          )}
        </div>
        {sent && <p className="ok">Thanks! Now add it to your calendar:</p>}
        <div className="row gap-s wrap">
          <button className="btn" onClick={() => downloadText("klauzmeet-booking.ics", buildIcs(inv), "text/calendar")}>
            <Icon name="calendar" size={16} /> Download calendar invite
          </button>
          <a className="btn" href={googleCalendarUrl(inv)} target="_blank" rel="noopener noreferrer">
            Add to Google Calendar
          </a>
        </div>
        <p className="muted small">Your calendar will remind you 1 day and 1 hour before. At the time of the call, open:</p>
        <input value={url} readOnly onFocus={(e) => e.target.select()} />
      </section>
    </div>
  );
}
