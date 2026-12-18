// Calendar invites (.ics) and "add to Google Calendar" links.
// Reminders are built into the invite (VALARM), so the guest's own calendar
// app does the reminding. No email server needed.

export type InviteInput = {
  uid: string;
  title: string;
  start: Date;
  durationMin: number;
  description: string;
  url: string;
  organizerName?: string;
  remindersMin?: number[]; // e.g. [1440, 60]
};

const pad = (n: number) => String(n).padStart(2, "0");

export function icsDate(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/** RFC 5545 text escaping. */
export const icsEscape = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** RFC 5545 line folding at 75 octets (approximated by characters). */
export function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts: string[] = [];
  let rest = line;
  parts.push(rest.slice(0, 75));
  rest = rest.slice(75);
  while (rest.length) {
    parts.push(" " + rest.slice(0, 74));
    rest = rest.slice(74);
  }
  return parts.join("\r\n");
}

export function buildIcs(e: InviteInput, now = new Date()): string {
  const end = new Date(e.start.getTime() + e.durationMin * 60_000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//KlauzMeet//Meetings//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.uid}@klauzmeet`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(e.start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(e.title)}`,
    `DESCRIPTION:${icsEscape(e.description)}`,
    `LOCATION:${icsEscape(e.url)}`,
    `URL:${e.url}`,
  ];
  if (e.organizerName) lines.push(`ORGANIZER;CN=${icsEscape(e.organizerName)}:mailto:noreply@klauz.invalid`);
  for (const m of e.remindersMin ?? [1440, 60]) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsEscape(e.title)}`,
      `TRIGGER:-PT${m}M`,
      "END:VALARM",
    );
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function googleCalendarUrl(e: InviteInput): string {
  const end = new Date(e.start.getTime() + e.durationMin * 60_000);
  const p = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${icsDate(e.start)}/${icsDate(end)}`,
    details: `${e.description}\n\nJoin: ${e.url}`,
    location: e.url,
  });
  return `https://calendar.google.com/calendar/render?${p}`;
}

export function downloadText(filename: string, text: string, type = "text/plain") {
  const blob = new Blob([text], { type });
  downloadBlob(filename, blob);
}

export function downloadBlob(filename: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export function inviteText(title: string, start: Date | null, url: string, prettyId: string, passcode?: string) {
  const when = start
    ? start.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" }) +
      ` (${Intl.DateTimeFormat().resolvedOptions().timeZone})`
    : "Now";
  return [
    `You're invited to a KlauzMeet meeting.`,
    ``,
    `Topic: ${title}`,
    `Time: ${when}`,
    ``,
    `Join in your browser (no download needed):`,
    url,
    ``,
    `Meeting ID: ${prettyId}`,
    ...(passcode ? [`Passcode: ${passcode}`] : []),
  ].join("\n");
}
