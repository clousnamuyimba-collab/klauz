// Everything KlauzMeet remembers lives in this browser's localStorage.
// There is no server: profiles, settings and meeting lists stay on this device.

export type Profile = { name: string; color: string };

export type Settings = {
  anthropicKey: string;
  aiModel: string;
  turnJson: string; // JSON array of RTCIceServer objects (optional)
  captionLang: string;
  lowBandwidth: boolean;
  mirrorSelf: boolean;
  relays: string; // optional custom signaling relays (wss://…), one per line
  separateAudio: boolean; // recordings also save one audio file per person
  autoSaveChat: boolean; // download the chat as a .txt file when leaving a meeting
  autoHideControls: boolean; // hide the meeting toolbar while presenting
  hideIp: boolean; // send calls through the TURN server so others can't see my IP address
  waitingRoomByDefault: boolean; // new instant meetings start with the waiting room on
};

export type ScheduledMeeting = {
  id: string; // full room id (base~hostUserId)
  title: string;
  start: string; // ISO
  durationMin: number;
  passcode: string;
  waitingRoom: boolean;
  createdAt: string;
};

const K = {
  profile: "klauz.profile",
  settings: "klauz.settings",
  identity: "klauz.identity",
  meetings: "klauz.meetings",
  history: "klauz.history",
} as const;

const COLORS = ["#4f46e5", "#0891b2", "#059669", "#d97706", "#dc2626", "#7c3aed", "#db2777", "#0d9488"];

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
function readArr<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

export const pickColor = (seed: string) => {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
};

export const getProfile = (): Profile => read<Profile>(K.profile, { name: "", color: COLORS[0] });
export const saveProfile = (p: Profile) => write(K.profile, p);

export const DEFAULT_SETTINGS: Settings = {
  anthropicKey: "",
  aiModel: "claude-sonnet-5-5",
  turnJson: "",
  captionLang: "en-US",
  lowBandwidth: false,
  mirrorSelf: true,
  relays: "",
  separateAudio: false,
  autoSaveChat: false,
  autoHideControls: true,
  hideIp: false,
  waitingRoomByDefault: false,
};
export const getSettings = (): Settings => read<Settings>(K.settings, DEFAULT_SETTINGS);
export const saveSettings = (s: Settings) => write(K.settings, s);

export const getStoredIdentity = (): string | null => {
  try {
    return localStorage.getItem(K.identity);
  } catch {
    return null;
  }
};
export const storeIdentity = (exported: string) => {
  try {
    localStorage.setItem(K.identity, exported);
  } catch {
    /* ignore */
  }
};

export const getMeetings = () =>
  readArr<ScheduledMeeting>(K.meetings).sort((a, b) => a.start.localeCompare(b.start));
export const saveMeeting = (m: ScheduledMeeting) =>
  write(K.meetings, [...readArr<ScheduledMeeting>(K.meetings).filter((x) => x.id !== m.id), m]);
export const deleteMeeting = (id: string) =>
  write(K.meetings, readArr<ScheduledMeeting>(K.meetings).filter((x) => x.id !== id));

export type HistoryEntry = { id: string; title: string; at: string; summary?: string };
export const getHistory = () => readArr<HistoryEntry>(K.history);
export const addHistory = (h: HistoryEntry) =>
  write(K.history, [h, ...readArr<HistoryEntry>(K.history).filter((x) => x.at !== h.at)].slice(0, 30));

/** ICE servers from Settings, or [] if none / invalid. */
export function turnServers(raw = getSettings().turnJson): RTCIceServer[] {
  raw = raw.trim();
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    const arr = Array.isArray(v) ? v : v?.iceServers;
    return Array.isArray(arr) ? arr.filter((s) => s && s.urls) : [];
  } catch {
    return [];
  }
}

/** Parse a list of relay URLs (comma, space or newline separated). Only ws:// and wss:// are kept. */
export function parseRelays(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter((x) => /^wss?:\/\/[^\s]+$/.test(x))
    .slice(0, 8);
}
export const customRelays = () => parseRelays(getSettings().relays);
