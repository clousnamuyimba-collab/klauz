// Booking pages without a server.
// The host's whole booking setup is packed into the link itself (after "#"),
// so the page can be opened by anyone, anywhere, and still show the right
// slots in the guest's own time zone.

export type BookingQuestion = { label: string; required: boolean };

export type BookingConfig = {
  v: 1;
  title: string;
  hostName: string;
  hostUserId: string; // makes the host the verified admin of every booked room
  hostEmail?: string;
  hostWhatsApp?: string; // digits with country code, e.g. 256700000000
  durationMin: number;
  days: number[]; // 0 = Sunday … 6 = Saturday, in host time zone
  startMin: number; // minutes after midnight, host time zone
  endMin: number;
  tz: string; // host IANA time zone
  rangeDays: number;
  bufferMin: number;
  noticeMin: number;
  questions: BookingQuestion[];
  relays?: string[]; // host's custom signaling relays, if any
  pub?: string; // host's public key, so the page's signature can be checked
};

// ---- link encoding (base64url JSON) ----
const toB64u = (s: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(s)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const fromB64u = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
};

export const encodeBooking = (c: BookingConfig) => toB64u(JSON.stringify(c));

export function decodeBooking(s: string): BookingConfig | null {
  try {
    const c = JSON.parse(fromB64u(s));
    if (c?.v !== 1 || typeof c.title !== "string" || !Array.isArray(c.days)) return null;
    if (!(c.durationMin > 0 && c.endMin > c.startMin)) return null;
    return c as BookingConfig;
  } catch {
    return null;
  }
}

// ---- time-zone math (no libraries) ----

/** Offset in ms of `tz` from UTC at instant `t` (positive east of UTC). */
export function tzOffsetMs(t: number, tz: string): number {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(t))) if (part.type !== "literal") p[part.type] = +part.value;
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return asUtc - Math.floor(t / 1000) * 1000;
}

/** The UTC instant for a wall-clock time in `tz`. */
export function zonedToUtc(y: number, m: number, d: number, minutes: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  let t = guess - tzOffsetMs(guess, tz);
  const off2 = tzOffsetMs(t, tz);
  t = guess - off2; // second pass fixes DST edges
  return t;
}

/** Calendar date (y, m, d, weekday) of instant `t` in `tz`. */
export function zonedDate(t: number, tz: string) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(new Date(t))) p[part.type] = part.value;
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, wd };
}

/** All bookable slot start times (UTC ms), soonest first. */
export function generateSlots(c: BookingConfig, now = Date.now()): number[] {
  const out: number[] = [];
  const step = c.durationMin + c.bufferMin;
  const earliest = now + c.noticeMin * 60_000;
  const lastDay = now + c.rangeDays * 86_400_000;
  // Walk host-calendar days starting from "today" in host tz.
  for (let i = 0; i <= c.rangeDays + 1; i++) {
    const day = zonedDate(now + i * 86_400_000, c.tz);
    if (!c.days.includes(day.wd)) continue;
    for (let m = c.startMin; m + c.durationMin <= c.endMin; m += step) {
      const t = zonedToUtc(day.y, day.m, day.d, m, c.tz);
      if (t >= earliest && t <= lastDay && !out.includes(t)) out.push(t);
    }
  }
  return out.sort((a, b) => a - b);
}

export const minutesToHHMM = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const hhmmToMinutes = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
