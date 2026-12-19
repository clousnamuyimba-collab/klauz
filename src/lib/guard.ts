// Small safety helpers for things other people send into a meeting.

/** Counts events per key and refuses them past a limit within a time window. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  allow(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    return true;
  }
}

/** Removes invisible and control characters, squashes spaces and limits length. */
export function cleanText(s: unknown, max: number): string {
  if (typeof s !== "string") return "";
  return s
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
    .slice(0, max);
}

export function cleanName(s: unknown): string {
  return cleanText(s, 40).replace(/\s+/g, " ").trim() || "Guest";
}

/** Names that try to look like staff or the host. */
const IMPOSTOR = /\b(host|co[\s-]?host|admin(istrator)?|moderator|organi[sz]er|owner|klauz\s*meet|official|support|staff|security)\b/i;
export const looksLikeStaff = (name: string) => IMPOSTOR.test(name);

const EMOJI = ["🦁", "🐘", "🦒", "🐢", "🦋", "🐬", "🦉", "🐝", "🌵", "🌻", "🍉", "🍋", "🥑", "🌶️", "🍄", "🌙", "⭐", "🔥", "🌈", "❄️", "⚡", "🎈", "🎸", "🚀", "⚓", "🔑", "🎲", "🏀", "📚", "🧭", "🪁", "🛶"];

/** Turns two connection fingerprints into the same short emoji code on both sides. */
export async function safetyCode(a: string, b: string): Promise<string> {
  const [x, y] = [a, b].map((s) => s.trim().toUpperCase()).sort();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`klauzmeet-safety|${x}|${y}`)));
  return Array.from(digest.slice(0, 5), (n) => EMOJI[n % EMOJI.length]).join(" ");
}

/** Reads the DTLS certificate fingerprint out of an SDP description. */
export function sdpFingerprint(sdp: string | undefined): string | null {
  const m = sdp?.match(/a=fingerprint:\S+ ([0-9A-Fa-f:]+)/);
  return m ? m[1] : null;
}
