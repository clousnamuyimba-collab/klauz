// GET|POST /ice-servers
// Returns short-lived STUN/TURN credentials from the configured provider.
// Secrets stay on the server; browsers only ever see time-limited credentials.
//
// TURN_PROVIDER=cloudflare  needs CLOUDFLARE_TURN_KEY_ID, CLOUDFLARE_TURN_KEY_API_TOKEN
// TURN_PROVIDER=metered     needs METERED_DOMAIN (e.g. myapp.metered.live), METERED_API_KEY
// TURN_PROVIDER=static      needs TURN_STATIC_JSON (an ICE servers array; for self-hosted coturn)
// unset                     returns public STUN only (LiveKit Cloud then uses its own TURN)

import { coversStrictNetworks, HttpError, normalizeIceServers, type IceServer } from "../core.ts";
import type { Deps } from "../deps.ts";
import { json, requireUser } from "../http.ts";

const PUBLIC_STUN: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];

let cache: { at: number; ttl: number; servers: IceServer[]; provider: string } | null = null;

export async function fetchIceServers(deps: Deps): Promise<{ iceServers: IceServer[]; provider: string; ttl: number }> {
  const provider = (deps.env("TURN_PROVIDER") ?? "").toLowerCase();
  const ttl = Math.min(Math.max(Number(deps.env("TURN_TTL_SECONDS")) || 6 * 3600, 600), 48 * 3600);
  // Reuse credentials until a quarter of their life is left (warm function instances).
  if (cache && cache.provider === provider && deps.now() - cache.at < cache.ttl * 750) {
    return { iceServers: cache.servers, provider, ttl: Math.round(cache.ttl - (deps.now() - cache.at) / 1000) };
  }
  let servers: IceServer[] = [];
  if (provider === "cloudflare") {
    const keyId = deps.env("CLOUDFLARE_TURN_KEY_ID");
    const token = deps.env("CLOUDFLARE_TURN_KEY_API_TOKEN");
    if (!keyId || !token) throw new HttpError(500, "TURN is not configured on the server.");
    const res = await deps.fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ ttl }),
    });
    if (!res.ok) throw new HttpError(502, `TURN provider error (${res.status}).`);
    servers = normalizeIceServers(await res.json());
  } else if (provider === "metered") {
    const domain = deps.env("METERED_DOMAIN");
    const apiKey = deps.env("METERED_API_KEY");
    if (!domain || !apiKey) throw new HttpError(500, "TURN is not configured on the server.");
    const res = await deps.fetch(`https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`);
    if (!res.ok) throw new HttpError(502, `TURN provider error (${res.status}).`);
    servers = normalizeIceServers(await res.json());
  } else if (provider === "static") {
    try {
      servers = normalizeIceServers(JSON.parse(deps.env("TURN_STATIC_JSON") ?? "[]"));
    } catch {
      throw new HttpError(500, "TURN_STATIC_JSON is not valid JSON.");
    }
  } else {
    return { iceServers: PUBLIC_STUN, provider: "none", ttl };
  }
  if (!servers.length) throw new HttpError(502, "TURN provider returned no servers.");
  cache = { at: deps.now(), ttl, servers, provider };
  return { iceServers: servers, provider, ttl };
}

export async function iceServers(req: Request, deps: Deps): Promise<Response> {
  await requireUser(req, deps);
  const r = await fetchIceServers(deps);
  return json(
    { ...r, strictNetworkReady: coversStrictNetworks(r.iceServers) },
    200,
    { "cache-control": "private, no-store" },
  );
}

/** For tests. */
export const _resetIceCache = () => {
  cache = null;
};
