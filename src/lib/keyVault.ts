// Keeps the user's Claude API key safe in this browser.
//
// Two ways to keep it:
//  - "pin": encrypted with AES-GCM using a key derived from the user's PIN
//    (PBKDF2-SHA256, 600,000 rounds). Only the encrypted form is stored; the
//    unlocked key lives in memory until the tab closes or the user locks it.
//  - "tab": kept in sessionStorage, so it's forgotten when the tab closes.
// Keys saved in plain text by older versions are still read, and Settings
// asks the user to protect them.

import { getSettings, saveSettings } from "./storage";

const VAULT = "klauz.keyvault";
const TAB = "klauz.tabkey";
const ROUNDS = 600_000;
const MAX_TRIES = 5;

type Vault = { v: 1; salt: string; iv: string; ct: string; rounds: number };
export type KeyState = "none" | "locked" | "unlocked" | "tab" | "plain";

let unlocked: string | null = null;
let failures = 0;
let waitUntil = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
export const onKeyChange = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function deriveKey(secret: string, salt: Uint8Array, rounds = ROUNDS): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/** Encrypt text with a secret. Returns base64 parts. */
export async function sealText(text: string, secret: string, rounds = ROUNDS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(secret, salt, rounds);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(text)));
  return { salt: b64(salt), iv: b64(iv), ct: b64(ct), rounds };
}

/** Decrypt what sealText made. Throws if the secret is wrong. */
export async function openText(p: { salt: string; iv: string; ct: string; rounds: number }, secret: string): Promise<string> {
  const key = await deriveKey(secret, unb64(p.salt), p.rounds);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p.iv) as BufferSource }, key, unb64(p.ct) as BufferSource);
  return new TextDecoder().decode(pt);
}

function readVault(): Vault | null {
  try {
    const raw = localStorage.getItem(VAULT);
    return raw ? (JSON.parse(raw) as Vault) : null;
  } catch {
    return null;
  }
}
function tabKey(): string | null {
  try {
    return sessionStorage.getItem(TAB);
  } catch {
    return null;
  }
}
function clearPlain() {
  const s = getSettings();
  if (s.anthropicKey) saveSettings({ ...s, anthropicKey: "" });
}

export function keyState(): KeyState {
  if (readVault()) return unlocked ? "unlocked" : "locked";
  if (tabKey()) return "tab";
  if (getSettings().anthropicKey) return "plain";
  return "none";
}

/** The key to use right now, or null if there is none or it's locked. */
export function currentKey(): string | null {
  if (readVault()) return unlocked;
  return tabKey() || getSettings().anthropicKey || null;
}

export const PIN_RULE = "At least 6 characters. A longer passphrase is stronger.";
export const pinOk = (pin: string) => pin.length >= 6;

export async function saveWithPin(apiKey: string, pin: string) {
  if (!pinOk(pin)) throw new Error(PIN_RULE);
  const sealed = await sealText(apiKey.trim(), pin);
  localStorage.setItem(VAULT, JSON.stringify({ v: 1, ...sealed } satisfies Vault));
  try {
    sessionStorage.removeItem(TAB);
  } catch {
    /* ignore */
  }
  clearPlain();
  unlocked = apiKey.trim();
  failures = 0;
  changed();
}

export function saveForTab(apiKey: string) {
  sessionStorage.setItem(TAB, apiKey.trim());
  localStorage.removeItem(VAULT);
  clearPlain();
  unlocked = null;
  changed();
}

/** Try a PIN. Returns null on success, or a message to show. */
export async function unlock(pin: string): Promise<string | null> {
  const v = readVault();
  if (!v) return "There's no locked key.";
  const now = Date.now();
  if (now < waitUntil) return `Too many wrong PINs. Try again in ${Math.ceil((waitUntil - now) / 1000)} seconds.`;
  try {
    unlocked = await openText(v, pin);
    failures = 0;
    changed();
    return null;
  } catch {
    failures++;
    if (failures >= MAX_TRIES) {
      waitUntil = Date.now() + 30_000 * 2 ** (failures - MAX_TRIES);
      return "Too many wrong PINs. Wait a moment before trying again.";
    }
    return `Wrong PIN. ${MAX_TRIES - failures} tries left before a pause.`;
  }
}

export function lockNow() {
  unlocked = null;
  changed();
}

export function forgetKey() {
  unlocked = null;
  localStorage.removeItem(VAULT);
  try {
    sessionStorage.removeItem(TAB);
  } catch {
    /* ignore */
  }
  clearPlain();
  changed();
}
