import { HttpError } from "./core.ts";
import type { AuthUser, Deps } from "./deps.ts";

export const corsHeaders: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-max-age": "86400",
};

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders, ...extra },
  });

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  if (req.method !== "POST") throw new HttpError(405, "Use POST.");
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > 200_000) throw new HttpError(413, "Request too large.");
  try {
    const v = await req.json();
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Send a JSON object.");
  }
}

export async function requireUser(req: Request, deps: Deps): Promise<AuthUser> {
  const u = await deps.auth(req);
  if (!u) throw new HttpError(401, "Please sign in again.");
  return u;
}

/** Wrap a handler: CORS preflight, JSON errors, no stack traces to clients. */
export function serveHandler(handler: (req: Request, deps: Deps) => Promise<Response>, deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    try {
      return await handler(req, deps);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Something went wrong on the server." }, 500);
    }
  };
}
