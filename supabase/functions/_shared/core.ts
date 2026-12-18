// Pure, dependency-free logic shared by the Edge Functions and the web app.
// No Deno or Node APIs here, so it runs (and is unit-tested) everywhere.

export type Role = "host" | "cohost" | "participant";
export type AdmissionStatus = "admitted" | "waiting" | "removed";

export type Breakout = {
  open: boolean;
  rooms: string[];
  assign: Record<string, number>; // userId -> room index
  selfSelect: boolean;
  endsAt: number; // epoch ms, 0 = no timer
  broadcast: { text: string; at: number } | null;
};

export type MeetingRow = {
  id: string;
  host_id: string;
  co_host_ids: string[];
  title: string;
  starts_at: string | null;
  duration_min: number;
  passcode_hash: string | null;
  waiting_room: boolean;
  locked: boolean;
  allow_chat: boolean;
  allow_screen: boolean;
  allow_unmute: boolean;
  captions_for_all: boolean;
  spotlight: string[];
  breakout: Breakout;
  max_participants: number;
  ended_at: string | null;
};

/** What every participant sees in the LiveKit room metadata (no secrets). */
export type PublicMeetingState = {
  v: 1;
  title: string;
  hostId: string;
  coHostIds: string[];
  waitingRoom: boolean;
  locked: boolean;
  allowChat: boolean;
  allowScreen: boolean;
  allowUnmute: boolean;
  captionsForAll: boolean;
  spotlight: string[];
  breakout: Breakout;
  ended: boolean;
};

export const EMPTY_BREAKOUT: Breakout = { open: false, rooms: [], assign: {}, selfSelect: false, endsAt: 0, broadcast: null };

export function publicState(m: MeetingRow): PublicMeetingState {
  return {
    v: 1,
    title: m.title,
    hostId: m.host_id,
    coHostIds: m.co_host_ids ?? [],
    waitingRoom: m.waiting_room,
    locked: m.locked,
    allowChat: m.allow_chat,
    allowScreen: m.allow_screen,
    allowUnmute: m.allow_unmute,
    captionsForAll: m.captions_for_all,
    spotlight: m.spotlight ?? [],
    breakout: { ...EMPTY_BREAKOUT, ...(m.breakout ?? {}) },
    ended: !!m.ended_at,
  };
}

export function parsePublicState(raw: string | undefined | null): PublicMeetingState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && v.v === 1 ? (v as PublicMeetingState) : null;
  } catch {
    return null;
  }
}

export function roleOf(m: Pick<MeetingRow, "host_id" | "co_host_ids">, userId: string): Role {
  if (m.host_id === userId) return "host";
  if ((m.co_host_ids ?? []).includes(userId)) return "cohost";
  return "participant";
}

export const isPrivileged = (r: Role) => r === "host" || r === "cohost";

// ---------- rooms & identities ----------

/** LiveKit room name for the main room or a breakout room. */
export const roomName = (meetingId: string, breakout = -1) =>
  breakout >= 0 ? `${meetingId}__br${breakout}` : meetingId;

export function parseRoomName(room: string): { meetingId: string; breakout: number } {
  const m = room.match(/^([a-z0-9]{10})(?:__br(\d{1,2}))?$/);
  if (!m) return { meetingId: room, breakout: -1 };
  return { meetingId: m[1], breakout: m[2] === undefined ? -1 : Number(m[2]) };
}

/** One account can join from several devices at once: identity = userId.deviceId */
export const identityFor = (userId: string, deviceId: string) => `${userId}.${deviceId}`;
export const userIdOfIdentity = (identity: string) => identity.split(".")[0];

export const MEETING_ID_RE = /^[a-z0-9]{10}$/;
export const DEVICE_ID_RE = /^[a-z0-9]{2,16}$/;

// ---------- passcodes ----------

export async function hashPasscode(meetingId: string, passcode: string): Promise<string> {
  const data = new TextEncoder().encode(`${meetingId}:${passcode.trim()}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- LiveKit permissions ----------

export type TrackSourceName = "camera" | "microphone" | "screen_share" | "screen_share_audio";

export type Permission = {
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
  canUpdateMetadata: boolean;
  canPublishSources: TrackSourceName[];
};

/**
 * What a participant may do in the SFU. Enforced by LiveKit itself, so a
 * modified browser can't unmute when the host disallows it, share a screen,
 * or see the meeting while still in the waiting room.
 */
export function permissionFor(role: Role, status: AdmissionStatus, m: Pick<MeetingRow, "allow_unmute" | "allow_screen" | "allow_chat">): Permission {
  if (status !== "admitted") {
    return { canPublish: false, canSubscribe: false, canPublishData: false, canUpdateMetadata: false, canPublishSources: [] };
  }
  if (isPrivileged(role)) {
    return {
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canUpdateMetadata: true,
      canPublishSources: ["camera", "microphone", "screen_share", "screen_share_audio"],
    };
  }
  const sources: TrackSourceName[] = ["camera"];
  if (m.allow_unmute) sources.push("microphone");
  if (m.allow_screen) sources.push("screen_share", "screen_share_audio");
  return { canPublish: true, canSubscribe: true, canPublishData: m.allow_chat, canUpdateMetadata: true, canPublishSources: sources };
}

// ---------- host actions ----------

export const HOST_ONLY_ACTIONS = new Set(["setCohost", "makeHost", "end"]);
export const MODERATOR_ACTIONS = new Set([
  "mute",
  "muteAll",
  "askUnmute",
  "stopVideo",
  "stopShare",
  "remove",
  "admit",
  "admitAll",
  "lowerHand",
  "lowerAllHands",
  "spotlight",
  "settings",
  "suspend",
  "breakoutOpen",
  "breakoutClose",
  "breakoutBroadcast",
  "breakoutMove",
  "roomsStatus",
  "setCohost",
  "makeHost",
  "end",
]);

export function mayPerform(role: Role, action: string): boolean {
  if (!MODERATOR_ACTIONS.has(action)) return false;
  if (HOST_ONLY_ACTIONS.has(action)) return role === "host";
  return isPrivileged(role);
}

export const SETTINGS_KEYS = ["title", "waiting_room", "locked", "allow_chat", "allow_screen", "allow_unmute", "captions_for_all"] as const;

/** Keep only known, correctly typed settings fields. */
export function sanitizeSettings(input: Record<string, unknown>): Partial<MeetingRow> {
  const out: Record<string, unknown> = {};
  for (const k of SETTINGS_KEYS) {
    if (!(k in input)) continue;
    const v = input[k];
    if (k === "title") {
      if (typeof v === "string" && v.trim()) out.title = v.trim().slice(0, 120);
    } else if (typeof v === "boolean") out[k] = v;
  }
  return out as Partial<MeetingRow>;
}

export function sanitizeBreakout(input: { rooms?: unknown; assign?: unknown; selfSelect?: unknown; minutes?: unknown }, now = Date.now()): Breakout {
  const rooms = Array.isArray(input.rooms)
    ? input.rooms.filter((r) => typeof r === "string").map((r) => (r as string).trim().slice(0, 40) || "Room").slice(0, 50)
    : [];
  if (!rooms.length) throw new HttpError(400, "Add at least one breakout room.");
  const assign: Record<string, number> = {};
  if (input.assign && typeof input.assign === "object") {
    for (const [u, i] of Object.entries(input.assign as Record<string, unknown>)) {
      if (typeof i === "number" && Number.isInteger(i) && i >= 0 && i < rooms.length) assign[u] = i;
    }
  }
  const minutes = typeof input.minutes === "number" ? Math.max(0, Math.min(240, Math.round(input.minutes))) : 0;
  return { open: true, rooms, assign, selfSelect: !!input.selfSelect, endsAt: minutes ? now + minutes * 60_000 : 0, broadcast: null };
}

/** May this user enter this breakout room? */
export function mayEnterBreakout(role: Role, userId: string, b: Breakout, index: number): boolean {
  if (index < 0) return true;
  if (!b.open || index >= b.rooms.length) return false;
  if (isPrivileged(role)) return true;
  return b.selfSelect || b.assign[userId] === index;
}

// ---------- Klauz AI limits ----------

export type AiLimits = {
  userDailyTokens: number;
  guestDailyTokens: number;
  meetingDailyTokens: number;
  userPerMinute: number;
  maxContextChars: number;
  maxOutputTokens: number;
};

export function aiLimitsFromEnv(env: (k: string) => string | undefined): AiLimits {
  const n = (k: string, d: number) => {
    const v = Number(env(k));
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    userDailyTokens: n("AI_USER_DAILY_TOKENS", 60_000),
    guestDailyTokens: n("AI_GUEST_DAILY_TOKENS", 20_000),
    meetingDailyTokens: n("AI_MEETING_DAILY_TOKENS", 250_000),
    userPerMinute: n("AI_USER_REQUESTS_PER_MINUTE", 6),
    maxContextChars: n("AI_MAX_CONTEXT_CHARS", 60_000),
    maxOutputTokens: n("AI_MAX_OUTPUT_TOKENS", 1200),
  };
}

export type AiUsageSnapshot = { userTokensToday: number; userRequestsLastMinute: number; meetingTokensToday: number };

export function checkAiLimits(u: AiUsageSnapshot, limits: AiLimits, isAnonymous: boolean): { ok: true } | { ok: false; status: number; message: string } {
  if (u.userRequestsLastMinute >= limits.userPerMinute)
    return { ok: false, status: 429, message: "You're asking Klauz AI very quickly. Please wait a minute." };
  const cap = isAnonymous ? limits.guestDailyTokens : limits.userDailyTokens;
  if (u.userTokensToday >= cap)
    return {
      ok: false,
      status: 429,
      message: isAnonymous
        ? "You've used today's Klauz AI allowance for guests. Sign in for a larger allowance."
        : "You've used today's Klauz AI allowance. It resets in 24 hours.",
    };
  if (u.meetingTokensToday >= limits.meetingDailyTokens)
    return { ok: false, status: 429, message: "This meeting has used today's Klauz AI allowance." };
  return { ok: true };
}

export const AI_MODES = ["ask", "catchup", "actions", "summary", "notes", "mentioned"] as const;
export type AiMode = (typeof AI_MODES)[number];

export const AI_SYSTEM = `You are Klauz AI, the meeting assistant inside KlauzMeet.
You get a meeting record: live-caption transcript, chat, Q&A and poll results.
Answer only from that record. If it doesn't contain the answer, say so plainly.
Be concise. Use short Markdown lists where they help. Never invent names, numbers or decisions.`;

export function aiInstruction(mode: AiMode, question: string, myName: string): string {
  switch (mode) {
    case "catchup":
      return "Catch me up: what has happened so far? Keep it short.";
    case "actions":
      return "List the action items so far, with owners if stated.";
    case "mentioned":
      return `Was my name (${myName}) mentioned? Quote where, briefly.`;
    case "notes":
      return "Draft concise live meeting notes in Markdown: topic, key points so far, decisions, action items, open questions.";
    case "summary":
      return `Write a meeting summary with these sections:
## Summary (3–5 sentences)
## Key points
## Decisions
## Action items (owner, if stated, and task)
## Open questions
Leave out a section if the record has nothing for it.`;
    default:
      return question.trim().slice(0, 2000);
  }
}

// ---------- ICE servers ----------

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

/** Normalise whatever a TURN provider returns into a clean RTCIceServer[]. */
export function normalizeIceServers(raw: unknown): IceServer[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && "iceServers" in raw
      ? Array.isArray((raw as { iceServers: unknown }).iceServers)
        ? ((raw as { iceServers: unknown[] }).iceServers)
        : [(raw as { iceServers: unknown }).iceServers]
      : [];
  const out: IceServer[] = [];
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const o = s as Record<string, unknown>;
    const urlsRaw = o.urls ?? o.url;
    const urls = (Array.isArray(urlsRaw) ? urlsRaw : [urlsRaw]).filter(
      // browsers block port 53; keep stun/turn/turns only
      (u): u is string => typeof u === "string" && /^(stun|turns?):/.test(u) && !/:53(\?|$)/.test(u),
    );
    if (!urls.length) continue;
    const entry: IceServer = { urls: urls.length === 1 ? urls[0] : urls };
    if (typeof o.username === "string") entry.username = o.username;
    if (typeof o.credential === "string") entry.credential = o.credential;
    out.push(entry);
  }
  return out;
}

/** Does this ICE list cover strict networks (TURN over TCP or TLS on 443)? */
export function coversStrictNetworks(servers: IceServer[]): boolean {
  const urls = servers.flatMap((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]));
  return urls.some((u) => /^turns:.*:443/.test(u) || /^turn:.*:443\?transport=tcp/.test(u) || /^turns:/.test(u));
}

// ---------- gallery planning (used by the web app) ----------

export type TileCandidate = {
  identity: string;
  isLocal: boolean;
  hasCamera: boolean;
  isScreenSharing: boolean;
  role: Role;
  joinedAt: number;
  handRaisedAt: number;
};

export type GalleryPlan = {
  page: number;
  pageCount: number;
  pageIdentities: string[]; // tiles to render on this page (in order)
  subscribeVideo: Set<string>; // remote identities whose camera we subscribe to
};

/**
 * Decide which video tiles to render and which remote cameras to subscribe to.
 * Never more than `pageSize` tiles, plus pinned / spotlighted / active speakers.
 */
export function planGallery(opts: {
  people: TileCandidate[];
  page: number;
  pageSize: number;
  view: "gallery" | "speakers";
  activeSpeakers: string[]; // most recent first
  pinned: string[];
  spotlight: string[];
}): GalleryPlan {
  const { people, pageSize, view } = opts;
  const byId = new Map(people.map((p) => [p.identity, p]));
  const featured = [...opts.pinned, ...opts.spotlight].filter((id, i, a) => byId.has(id) && a.indexOf(id) === i);

  let ordered: TileCandidate[];
  if (view === "speakers") {
    const recent = opts.activeSpeakers.filter((id) => byId.has(id));
    const ids = [...featured, ...recent].filter((id, i, a) => a.indexOf(id) === i);
    const local = people.find((p) => p.isLocal);
    if (local && !ids.includes(local.identity)) ids.push(local.identity);
    ordered = ids.map((id) => byId.get(id)!).slice(0, pageSize);
    return {
      page: 0,
      pageCount: 1,
      pageIdentities: ordered.map((p) => p.identity),
      subscribeVideo: new Set(ordered.filter((p) => !p.isLocal && p.hasCamera).map((p) => p.identity)),
    };
  }

  const rank = (p: TileCandidate) => (p.isLocal ? 0 : p.role === "host" ? 1 : p.role === "cohost" ? 2 : p.hasCamera ? 3 : 4);
  ordered = [...people].sort((a, b) => rank(a) - rank(b) || a.joinedAt - b.joinedAt || a.identity.localeCompare(b.identity));
  // featured people go first so they're always on page 1
  ordered = [...featured.map((id) => byId.get(id)!), ...ordered.filter((p) => !featured.includes(p.identity))];

  const pageCount = Math.max(1, Math.ceil(ordered.length / pageSize));
  const page = Math.min(Math.max(0, opts.page), pageCount - 1);
  const slice = ordered.slice(page * pageSize, page * pageSize + pageSize);
  const subscribe = new Set(slice.filter((p) => !p.isLocal && p.hasCamera).map((p) => p.identity));
  for (const id of featured) if (byId.get(id)?.hasCamera && !byId.get(id)?.isLocal) subscribe.add(id);
  return { page, pageCount, pageIdentities: slice.map((p) => p.identity), subscribeVideo: subscribe };
}

// ---------- misc ----------

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function clampName(name: unknown): string {
  return typeof name === "string" && name.trim() ? name.trim().replace(/\s+/g, " ").slice(0, 40) : "Guest";
}
