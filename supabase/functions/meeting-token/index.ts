// Supabase Edge Function: /functions/v1/meeting-token
import { serveHandler } from "../_shared/http.ts";
import { liveDeps } from "../_shared/live.ts";
import { meetingToken } from "../_shared/handlers/meetingToken.ts";

Deno.serve(serveHandler(meetingToken, liveDeps));
