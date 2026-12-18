// Supabase Edge Function: /functions/v1/engage
import { serveHandler } from "../_shared/http.ts";
import { liveDeps } from "../_shared/live.ts";
import { engage } from "../_shared/handlers/engage.ts";

Deno.serve(serveHandler(engage, liveDeps));
