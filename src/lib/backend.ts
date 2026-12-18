// Talks to Supabase (auth + database) and the KlauzMeet Edge Functions.
import { createClient, type Session, type SupabaseClient, type User } from "@supabase/supabase-js";

const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const backendConfigured = !!(URL_ && ANON);

export const supabase: SupabaseClient | null = backendConfigured
  ? createClient(URL_!, ANON!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function sb(): SupabaseClient {
  if (!supabase) throw new ApiError(503, "KlauzMeet's server isn't connected yet. See the README to set it up.");
  return supabase;
}

/** Current session; signs in anonymously if there is none (guests can still host). */
export async function ensureSession(): Promise<Session> {
  const c = sb();
  const { data } = await c.auth.getSession();
  if (data.session) return data.session;
  const { data: anon, error } = await c.auth.signInAnonymously();
  if (error || !anon.session) throw new ApiError(401, error?.message ?? "Couldn't start a session.");
  return anon.session;
}

export async function currentUser(): Promise<User | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
}

/** A short random id for this browser tab, so one account can join from several devices. */
export function deviceId(): string {
  try {
    let d = sessionStorage.getItem("klauz.device");
    if (!d) {
      d = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("");
      sessionStorage.setItem("klauz.device", d);
    }
    return d;
  } catch {
    return "tab" + Math.floor(Math.random() * 1e6);
  }
}

const fnUrl = (name: string) => `${URL_}/functions/v1/${name}`;

async function authHeaders(): Promise<Record<string, string>> {
  const s = await ensureSession();
  return { authorization: `Bearer ${s.access_token}`, apikey: ANON!, "content-type": "application/json" };
}

/** Call an Edge Function and return its JSON (throws ApiError with the server's message). */
export async function callFn<T = Record<string, unknown>>(name: string, body: unknown = {}): Promise<T> {
  sb();
  let res: Response;
  try {
    res = await fetch(fnUrl(name), { method: "POST", headers: await authHeaders(), body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your internet connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status}).`);
  return data as T;
}

/** Stream Klauz AI's answer. Calls onText for each chunk; resolves when done. */
export async function streamAi(
  body: { meetingId?: string; mode: string; question?: string; context: string; myName?: string },
  onText: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  sb();
  const res = await fetch(fnUrl("klauz-ai"), { method: "POST", headers: await authHeaders(), body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(res.status, (data as { error?: string }).error ?? "Klauz AI isn't available right now.");
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const line = chunk.split("\n").find((l) => l.startsWith("data: "));
      if (!line) continue;
      const ev = JSON.parse(line.slice(6));
      if (ev.t) onText(ev.t);
      if (ev.error) throw new ApiError(500, ev.error);
    }
  }
}

export type IceInfo = { iceServers: RTCIceServer[]; provider: string; ttl: number; strictNetworkReady: boolean };
let iceCache: { at: number; info: IceInfo } | null = null;
export async function getIceServers(): Promise<IceInfo> {
  if (iceCache && Date.now() - iceCache.at < (iceCache.info.ttl * 1000) / 2) return iceCache.info;
  const info = await callFn<IceInfo>("ice-servers");
  iceCache = { at: Date.now(), info };
  return info;
}
