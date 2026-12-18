import { createUserIdentity, exportUserIdentity, importUserIdentity, type UserIdentity } from "trystero";
import { getStoredIdentity, storeIdentity } from "../lib/storage";

// The host's signing key. Created once per browser and kept in localStorage,
// so this browser stays the verified host of every meeting it creates.
let cached: Promise<UserIdentity> | null = null;

export function getHostIdentity(): Promise<UserIdentity> {
  if (!cached) {
    cached = (async () => {
      const stored = getStoredIdentity();
      if (stored) {
        try {
          return await importUserIdentity(stored);
        } catch {
          /* corrupted: make a new one */
        }
      }
      const id = await createUserIdentity();
      storeIdentity(exportUserIdentity(id));
      return id;
    })();
  }
  return cached;
}

export async function getMyUserId(): Promise<string> {
  return (await getHostIdentity()).userId;
}
