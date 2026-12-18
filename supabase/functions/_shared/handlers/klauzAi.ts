// POST /klauz-ai  { meetingId?, mode, question?, context, myName? }
// Streams Claude's answer back as Server-Sent Events:
//   data: {"t":"text chunk"}            (repeated)
//   data: {"done":true,"usage":{...}}   (last)
//   data: {"error":"message"}           (on failure)
// Uses one server-side ANTHROPIC_API_KEY; per-user and per-meeting limits and
// token usage are tracked in ai_usage.

import { AI_MODES, AI_SYSTEM, aiInstruction, aiLimitsFromEnv, checkAiLimits, HttpError, MEETING_ID_RE, type AiMode } from "../core.ts";
import type { Deps } from "../deps.ts";
import { corsHeaders, json, readJson, requireUser } from "../http.ts";

export async function klauzAi(req: Request, deps: Deps): Promise<Response> {
  const user = await requireUser(req, deps);
  const body = await readJson(req);
  const apiKey = deps.env("ANTHROPIC_API_KEY");
  if (!apiKey) throw new HttpError(503, "Klauz AI isn't set up on the server yet.");
  const model = deps.env("ANTHROPIC_MODEL") || "claude-sonnet-5-5";
  const limits = aiLimitsFromEnv(deps.env);

  const mode = (AI_MODES as readonly string[]).includes(String(body.mode)) ? (body.mode as AiMode) : "ask";
  const question = typeof body.question === "string" ? body.question : "";
  if (mode === "ask" && !question.trim()) throw new HttpError(400, "Type a question.");
  const context = typeof body.context === "string" ? body.context.slice(-limits.maxContextChars) : "";
  const meetingId = typeof body.meetingId === "string" && MEETING_ID_RE.test(body.meetingId) ? body.meetingId : null;

  // A meeting's AI budget can only be spent by people who were admitted to it.
  if (meetingId) {
    const p = await deps.db.getParticipant(meetingId, user.id);
    if (!p || p.status !== "admitted") throw new HttpError(403, "Join the meeting to use Klauz AI for it.");
  }

  const usage = await deps.db.aiUsage(user.id, meetingId, deps.now());
  const verdict = checkAiLimits(usage, limits, user.isAnonymous);
  if (!verdict.ok) return json({ error: verdict.message }, verdict.status);

  const myName = typeof body.myName === "string" ? body.myName.slice(0, 40) : "";
  const usageId = await deps.db.startAiUsage({ user_id: user.id, meeting_id: meetingId, model });

  let upstream: Response;
  try {
    upstream = await deps.fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: limits.maxOutputTokens,
        stream: true,
        system: AI_SYSTEM,
        messages: [
          {
            role: "user",
            content: `<meeting_record>\n${context || "(empty)"}\n</meeting_record>\n\n${aiInstruction(mode, question, myName)}`,
          },
        ],
      }),
    });
  } catch {
    await deps.db.finishAiUsage(usageId, 0, 0, "error");
    throw new HttpError(502, "Couldn't reach Claude. Try again.");
  }
  if (!upstream.ok || !upstream.body) {
    await deps.db.finishAiUsage(usageId, 0, 0, "error");
    const status = upstream.status === 429 || upstream.status === 529 ? 503 : 502;
    throw new HttpError(status, status === 503 ? "Klauz AI is busy. Try again in a moment." : "Klauz AI had a problem. Try again.");
  }

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let inTok = 0;
  let outTok = 0;
  let finished = false;
  const finish = async (status: "done" | "error") => {
    if (finished) return;
    finished = true;
    await deps.db.finishAiUsage(usageId, inTok, outTok, status).catch(() => {});
  };

  const reader = upstream.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      let buf = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            let ev: Record<string, any>;
            try {
              ev = JSON.parse(data);
            } catch {
              continue;
            }
            if (ev.type === "message_start") inTok = ev.message?.usage?.input_tokens ?? 0;
            else if (ev.type === "message_delta") outTok = ev.usage?.output_tokens ?? outTok;
            else if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta")
              controller.enqueue(enc.encode(`data: ${JSON.stringify({ t: ev.delta.text })}\n\n`));
            else if (ev.type === "error") throw new Error(ev.error?.message ?? "stream error");
          }
        }
        await finish("done");
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ done: true, usage: { input: inTok, output: outTok } })}\n\n`));
      } catch {
        await finish("error");
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ error: "The answer was cut off. Try again." })}\n\n`));
      }
      controller.close();
    },
    async cancel() {
      await reader.cancel().catch(() => {});
      await finish("done");
    },
  });

  return new Response(stream, {
    headers: { ...corsHeaders, "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}
