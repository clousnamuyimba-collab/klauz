// Meeting IDs and links.
//
// A KlauzMeet room id looks like  "k7m2qx9a4d~<hostUserId>".
// The part after "~" is the host's public-key fingerprint, so every guest can
// verify who the real host is without any server (Trystero's roles plugin).

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // no look-alikes (l, o, 0, 1)

export function randomCode(len = 10): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export const roomIdFor = (base: string, hostUserId: string) => `${base}~${hostUserId}`;

export function splitRoomId(id: string): { base: string; host: string | null } {
  const i = id.indexOf("~");
  return i === -1 ? { base: id, host: null } : { base: id.slice(0, i), host: id.slice(i + 1) };
}

/** Human-friendly meeting number: "k7m-2qx-9a4d". */
export function prettyId(id: string): string {
  const { base } = splitRoomId(id);
  return base.length === 10 ? `${base.slice(0, 3)}-${base.slice(3, 6)}-${base.slice(6)}` : base;
}

export function appBaseUrl(): string {
  const { origin, pathname } = window.location;
  return origin + pathname.replace(/index\.html$/, "");
}

/** Shareable join link. The passcode lives in the #fragment, which browsers never send to any server. */
export function joinLink(roomId: string, passcode?: string, relays: string[] = []): string {
  const p = new URLSearchParams();
  if (passcode) p.set("pwd", passcode);
  if (relays.length) p.set("r", relays.join(","));
  const q = p.toString();
  return `${appBaseUrl()}#/j/${encodeURIComponent(roomId)}${q ? "?" + q : ""}`;
}

/**
 * Accepts a full KlauzMeet link, "#/j/…" fragment, or a raw room id.
 * Returns null when nothing usable is found.
 */
export function parseJoinInput(input: string): { roomId: string; passcode: string; relays?: string } | null {
  const s = input.trim();
  if (!s) return null;
  const m = s.match(/#\/j\/([^?\s]+)(?:\?([^\s]*))?/);
  if (m) {
    const params = new URLSearchParams(m[2] ?? "");
    const r = params.get("r");
    return { roomId: decodeURIComponent(m[1]), passcode: params.get("pwd") ?? "", ...(r ? { relays: r } : {}) };
  }
  if (/^[a-z0-9]{6,}~[A-Za-z0-9_-]+$/.test(s)) return { roomId: s, passcode: "" };
  return null;
}
