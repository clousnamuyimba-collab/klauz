// POST /engage  { meetingId, op, ... }
// Polls, quizzes and Q&A, stored in Postgres and validated on the server.
// After a change that everyone should see, a small "engage" notice is sent
// through LiveKit so open panels refresh. Individual votes/answers don't
// trigger a broadcast (that would be 1,000 × 1,000 messages); hosts' panels
// refresh on a short timer instead.

import { HttpError, isPrivileged, MEETING_ID_RE, roleOf, roomName, userIdOfIdentity, type Role } from "../core.ts";
import type { Deps, PollRow } from "../deps.ts";
import { json, readJson, requireUser } from "../http.ts";

const uuid = () => crypto.randomUUID();

export async function engage(req: Request, deps: Deps): Promise<Response> {
  const user = await requireUser(req, deps);
  const body = await readJson(req);
  const meetingId = String(body.meetingId ?? "");
  const op = String(body.op ?? "state");
  if (!MEETING_ID_RE.test(meetingId)) throw new HttpError(400, "Invalid meeting.");
  const m = await deps.db.getMeeting(meetingId);
  if (!m) throw new HttpError(404, "Meeting not found.");
  const role: Role = roleOf(m, user.id);
  const priv = isPrivileged(role);
  const me = await deps.db.getParticipant(meetingId, user.id);
  if (!priv && me?.status !== "admitted") throw new HttpError(403, "Join the meeting first.");

  const notify = (kind: "polls" | "questions") =>
    deps.lk.sendData(roomName(meetingId), { type: "engage", kind }).catch(() => {});
  const needPriv = () => {
    if (!priv) throw new HttpError(403, "Only the host or a co-host can do that.");
  };

  switch (op) {
    case "state":
      return json(await buildState(deps, meetingId, user.id, priv));

    case "pollSave": {
      needPriv();
      const p = (body.poll ?? {}) as Record<string, unknown>;
      const options = Array.isArray(p.options) ? p.options.map((o) => String(o).trim().slice(0, 150)).filter(Boolean).slice(0, 10) : [];
      const question = String(p.question ?? "").trim().slice(0, 300);
      if (!question || options.length < 2) throw new HttpError(400, "A poll needs a question and at least two options.");
      const quiz = !!p.quiz;
      const multi = !!p.multi;
      const correct = Array.isArray(p.correct) ? [...new Set(p.correct.filter((i) => Number.isInteger(i) && i >= 0 && i < options.length) as number[])] : [];
      if (quiz && !correct.length) throw new HttpError(400, "Mark the correct answer for the quiz.");
      const status = ["draft", "open", "closed"].includes(String(p.status)) ? (p.status as PollRow["status"]) : "draft";
      const existing = typeof p.id === "string" ? (await deps.db.listPolls(meetingId)).find((x) => x.id === p.id) : undefined;
      const saved = await deps.db.upsertPoll({
        id: existing?.id ?? uuid(),
        meeting_id: meetingId,
        question,
        options,
        multi,
        quiz,
        correct: multi ? correct : correct.slice(0, 1),
        anonymous: !!p.anonymous,
        status,
        shared: !!p.shared,
      });
      if (status !== "draft" || existing?.status !== "draft") await notify("polls");
      return json({ ok: true, poll: saved });
    }
    case "pollDelete":
      needPriv();
      await deps.db.deletePoll(meetingId, String(body.pollId ?? ""));
      await notify("polls");
      return json({ ok: true });

    case "pollAnswer": {
      const poll = (await deps.db.listPolls(meetingId)).find((x) => x.id === body.pollId);
      if (!poll || poll.status !== "open") throw new HttpError(409, "This poll isn't open.");
      const choice = Array.isArray(body.choice)
        ? [...new Set(body.choice.filter((i) => Number.isInteger(i) && i >= 0 && i < poll.options.length) as number[])]
        : [];
      if (!choice.length || (!poll.multi && choice.length > 1)) throw new HttpError(400, "Pick an answer.");
      await deps.db.upsertAnswer(poll.id, user.id, choice);
      return json({ ok: true });
    }

    case "ask": {
      const text = String(body.text ?? "").trim().slice(0, 500);
      if (!text) throw new HttpError(400, "Type a question.");
      const mine = (await deps.db.listQuestions(meetingId)).filter((q) => q.user_id === user.id);
      if (mine.length >= 20) throw new HttpError(429, "You've asked a lot of questions already. Wait for answers first.");
      await deps.db.insertQuestion({
        meeting_id: meetingId,
        user_id: user.id,
        display_name: me?.display_name || (await deps.db.displayName(user.id)) || "Someone",
        text,
        anonymous: !!body.anonymous,
      });
      await notify("questions");
      return json({ ok: true });
    }
    case "vote": {
      const q = (await deps.db.listQuestions(meetingId)).find((x) => x.id === body.questionId);
      if (!q) throw new HttpError(404, "Question not found.");
      if (q.user_id === user.id) throw new HttpError(400, "You can't upvote your own question.");
      await deps.db.toggleVote(q.id, user.id);
      return json({ ok: true });
    }
    case "qUpdate": {
      needPriv();
      const patchIn = (body.patch ?? {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const k of ["answered", "live", "dismissed"]) if (typeof patchIn[k] === "boolean") patch[k] = patchIn[k];
      if (typeof patchIn.answer === "string") patch.answer = patchIn.answer.trim().slice(0, 1000) || null;
      const q = await deps.db.updateQuestion(meetingId, String(body.questionId ?? ""), patch);
      if (!q) throw new HttpError(404, "Question not found.");
      await notify("questions");
      return json({ ok: true });
    }
    case "qAnswerPrivate": {
      needPriv();
      const q = (await deps.db.listQuestions(meetingId)).find((x) => x.id === body.questionId);
      if (!q) throw new HttpError(404, "Question not found.");
      const text = String(body.text ?? "").trim().slice(0, 1000);
      if (!text) throw new HttpError(400, "Type an answer.");
      const targets = (await deps.lk.listParticipants(roomName(meetingId)))
        .filter((p) => (p.attributes.userId || userIdOfIdentity(p.identity)) === q.user_id)
        .map((p) => p.identity);
      if (targets.length)
        await deps.lk.sendData(roomName(meetingId), { type: "qaPrivate", question: q.text, text, from: me?.display_name || "Host" }, targets);
      await deps.db.updateQuestion(meetingId, q.id, { answered: true, live: false });
      await notify("questions");
      return json({ ok: true, delivered: targets.length > 0 });
    }
    default:
      throw new HttpError(400, "Unknown operation.");
  }
}

export async function buildState(deps: Deps, meetingId: string, userId: string, priv: boolean) {
  const polls = (await deps.db.listPolls(meetingId)).filter((p) => priv || p.status !== "draft");
  const answers = await deps.db.listAnswers(polls.map((p) => p.id));
  const pollsOut = polls.map((p) => {
    const mine = answers.find((a) => a.poll_id === p.id && a.user_id === userId)?.choice ?? null;
    const showResults = priv || p.shared;
    const theirs = answers.filter((a) => a.poll_id === p.id);
    const counts = p.options.map((_, i) => theirs.filter((a) => a.choice.includes(i)).length);
    const isCorrect = (c: number[]) => c.length === p.correct.length && c.every((i) => p.correct.includes(i));
    return {
      id: p.id,
      question: p.question,
      options: p.options,
      multi: p.multi,
      quiz: p.quiz,
      anonymous: p.anonymous,
      status: p.status,
      shared: p.shared,
      myAnswer: mine,
      total: theirs.length,
      counts: showResults ? counts : null,
      correct: p.quiz && (priv || p.shared) ? p.correct : null,
      myCorrect: p.quiz && p.shared && mine ? isCorrect(mine) : null,
      correctCount: priv && p.quiz ? theirs.filter((a) => isCorrect(a.choice)).length : null,
    };
  });

  const qs = (await deps.db.listQuestions(meetingId)).filter((q) => priv || !q.dismissed || q.user_id === userId);
  const votes = await deps.db.listVotes(qs.map((q) => q.id));
  const questions = qs
    .map((q) => ({
      id: q.id,
      text: q.text,
      name: q.anonymous ? "Anonymous" : q.display_name,
      mine: q.user_id === userId,
      votes: votes.filter((v) => v.question_id === q.id).length,
      voted: votes.some((v) => v.question_id === q.id && v.user_id === userId),
      answered: q.answered,
      live: q.live,
      dismissed: q.dismissed,
      answer: q.answer,
      createdAt: q.created_at,
    }))
    .sort((a, b) => b.votes - a.votes || a.createdAt.localeCompare(b.createdAt));
  return { polls: pollsOut, questions };
}
