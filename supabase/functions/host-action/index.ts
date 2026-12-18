// Supabase Edge Function: /functions/v1/host-action
import { serveHandler } from "../_shared/http.ts";
import { liveDeps } from "../_shared/live.ts";
import { hostAction } from "../_shared/handlers/hostAction.ts";

Deno.serve(serveHandler(hostAction, liveDeps));
