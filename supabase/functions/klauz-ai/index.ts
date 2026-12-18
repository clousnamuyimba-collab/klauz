// Supabase Edge Function: /functions/v1/klauz-ai
import { serveHandler } from "../_shared/http.ts";
import { liveDeps } from "../_shared/live.ts";
import { klauzAi } from "../_shared/handlers/klauzAi.ts";

Deno.serve(serveHandler(klauzAi, liveDeps));
