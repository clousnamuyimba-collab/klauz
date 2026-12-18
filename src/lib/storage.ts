// Small per-device preferences. Accounts, meetings and host roles live in the
// database now; nothing here decides who is a host.

export type Profile = { name: string };

export type Settings = {
  captionLang: string;
  lowBandwidth: boolean;
  mirrorSelf: boolean;
};

const K = { profile: "klauz.profile", settings: "klauz.settings", history: "klauz.history" } as const;
const COLORS = ["#4f46e5", "#0891b2", "#059669", "#d97706", "#dc2626", "#7c3aed", "#db2777", "#0d9488"];

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked */
  }
}

export const pickColor = (seed: string) => {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
};

export const getProfile = (): Profile => read<Profile>(K.profile, { name: "" });
export const saveProfile = (p: Profile) => write(K.profile, { name: p.name });

export const DEFAULT_SETTINGS: Settings = { captionLang: "en-US", lowBandwidth: false, mirrorSelf: true };
export const getSettings = (): Settings => read<Settings>(K.settings, DEFAULT_SETTINGS);
export const saveSettings = (s: Settings) => write(K.settings, s);

export type HistoryEntry = { id: string; title: string; at: string; summary?: string };
export const getHistory = (): HistoryEntry[] => {
  try {
    const v = JSON.parse(localStorage.getItem(K.history) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
export const addHistory = (h: HistoryEntry) =>
  write(K.history, [h, ...getHistory().filter((x) => x.at !== h.at)].slice(0, 30));
