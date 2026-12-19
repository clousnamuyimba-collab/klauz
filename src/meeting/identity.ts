import { createUserIdentity, exportUserIdentity, importUserIdentity, type UserIdentity } from "trystero";
import { getStoredIdentity, storeIdentity } from "../lib/storage";
import { openText, sealText } from "../lib/keyVault";

// The host's signing key. Created once per browser and kept in localStorage,
// so this browser stays the verified host of every meeting it creates.
// It can be locked with a PIN: then only the encrypted form is stored, and it
// is unlocked in memory for the open tab.

const SEALED = "sealed:";
const MAX_TRIES = 5;

let cached: Promise<UserIdentity> | null = null;
let unlockedExport: string | null = null;
let temporary = false;
let failures = 0;
let waitUntil = 0;
const listeners = new Set<() => void>();
const changed = () => {
  cached = null;
  listeners.forEach((l) => l());
};
export const onHostKeyChange = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export class HostKeyLocked extends Error {}

const stored = () => getStoredIdentity();
export const hostKeyProtected = () => !!stored()?.startsWith(SEALED);
/** True when the host key is PIN-locked and hasn't been unlocked in this tab. */
export const isHostKeyLocked = () => hostKeyProtected() && !unlockedExport && !temporary;

export function getHostIdentity(): Promise<UserIdentity> {
  if (!cached) {
    cached = (async () => {
      const s = stored();
      if (s?.startsWith(SEALED)) {
        if (unlockedExport) return importUserIdentity(unlockedExport);
        if (temporary) return createUserIdentity(); // not saved: a one-off guest identity
        throw new HostKeyLocked("Your host key is locked.");
      }
      if (s) {
        try {
          return await importUserIdentity(s);
        } catch {
          /* corrupted: make a new one */
        }
      }
      const id = await createUserIdentity();
      storeIdentity(exportUserIdentity(id));
      return id;
    })();
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}

export async function getMyUserId(): Promise<string> {
  return (await getHostIdentity()).userId;
}

/** Try a PIN. Returns null on success, or a message to show. */
export async function unlockHostKey(pin: string): Promise<string | null> {
  const s = stored();
  if (!s?.startsWith(SEALED)) return null;
  if (Date.now() < waitUntil) return `Too many wrong PINs. Try again in ${Math.ceil((waitUntil - Date.now()) / 1000)} seconds.`;
  try {
    const exp = await openText(JSON.parse(s.slice(SEALED.length)), pin);
    await importUserIdentity(exp);
    unlockedExport = exp;
    failures = 0;
    temporary = false;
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

/** Lock the host key with a PIN (it must be available, i.e. unlocked or not yet protected). */
export async function protectHostKey(pin: string) {
  const exp = exportUserIdentity(await getHostIdentity());
  if (temporary) throw new Error("Unlock your host key first.");
  storeIdentity(SEALED + JSON.stringify(await sealText(exp, pin)));
  unlockedExport = exp;
  changed();
}

/** Remove the PIN (keeps the key, stored unprotected). Needs the key unlocked. */
export async function unprotectHostKey() {
  if (!unlockedExport) throw new Error("Unlock your host key first.");
  storeIdentity(unlockedExport);
  changed();
}

export function lockHostKeyNow() {
  unlockedExport = null;
  temporary = false;
  changed();
}

/** Carry on without the host key in this tab (join meetings as an ordinary guest). */
export function useTemporaryIdentity() {
  temporary = true;
  changed();
}
