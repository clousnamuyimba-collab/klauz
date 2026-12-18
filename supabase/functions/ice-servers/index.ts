// Supabase Edge Function: /functions/v1/ice-servers
import { serveHandler } from "../_shared/http.ts";
import { liveDeps } from "../_shared/live.ts";
import { iceServers } from "../_shared/handlers/iceServers.ts";

Deno.serve(serveHandler(iceServers, liveDeps));
