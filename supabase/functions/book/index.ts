// Supabase Edge Function: /functions/v1/book
import { serveHandler } from "../_shared/http.ts";
import { liveDeps } from "../_shared/live.ts";
import { book } from "../_shared/handlers/book.ts";

Deno.serve(serveHandler(book, liveDeps));
