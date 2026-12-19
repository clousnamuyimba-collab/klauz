/*!
 * KlauzMeet — Copyright (c) 2026 clousnamuyimba-collab. All rights reserved.
 * Proprietary software. Copying, hosting or redistributing any part of it
 * without written permission is not allowed. Official site:
 * https://clousnamuyimba-collab.github.io/klauz/
 */

/** The only places KlauzMeet is allowed to run. Add a custom domain here if you get one. */
export const OFFICIAL_HOSTS = ["klauzmeet.github.io", "clousnamuyimba-collab.github.io", "localhost", "127.0.0.1", "[::1]"];
export const OFFICIAL_URL = "https://clousnamuyimba-collab.github.io/klauz/";

/** A unique marker that the copy-watch check searches for on GitHub. Don't change it. */
export const KLAUZ_FINGERPRINT = "KlauzMeet-owned-by-clousnamuyimba-collab-c7f1e94b";

export function isOfficialHost(host: string = typeof location !== "undefined" ? location.hostname : ""): boolean {
  return OFFICIAL_HOSTS.includes(host.toLowerCase());
}
