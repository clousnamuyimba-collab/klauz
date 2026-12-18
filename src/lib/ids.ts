// Meeting IDs and invite links. A meeting ID is 10 letters/digits ("k7m2qx9a4d");
// who hosts it is stored in the database, not in the link.

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

export function randomCode(len = 10): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export const newMeetingId = () => randomCode(10);

/** "k7m-2qx-9a4d" */
export function prettyId(id: string): string {
  return id.length === 10 ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;
}

export function appBaseUrl(): string {
  const { origin, pathname } = window.location;
  return origin + pathname.replace(/index\.html$/, "");
}

/** Shareable join link. The passcode lives after "#", which browsers never send to any server. */
export function joinLink(meetingId: string, passcode?: string | null): string {
  const q = passcode ? `?pwd=${encodeURIComponent(passcode)}` : "";
  return `${appBaseUrl()}#/j/${meetingId}${q}`;
}

/** Accepts a full invite link, a "#/j/…" fragment, or a meeting ID (with or without dashes). */
export function parseJoinInput(input: string): { meetingId: string; passcode: string } | null {
  const s = input.trim();
  if (!s) return null;
  const m = s.match(/#\/j\/([a-z0-9]{10})(?:~[^?\s]*)?(?:\?([^\s]*))?/i);
  if (m) {
    const params = new URLSearchParams(m[2] ?? "");
    return { meetingId: m[1].toLowerCase(), passcode: params.get("pwd") ?? "" };
  }
  const bare = s.replace(/[\s-]/g, "").toLowerCase();
  if (/^[a-z0-9]{10}$/.test(bare)) return { meetingId: bare, passcode: "" };
  return null;
}
