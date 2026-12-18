// Production dependencies: Supabase (auth + Postgres via the service role)
// and the LiveKit server API. Only Edge Function entry points import this.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { AccessToken, DataPacket_Kind, RoomServiceClient, TrackSource } from "npm:livekit-server-sdk@2";
import { HttpError, type MeetingRow, type Permission, type TrackSourceName } from "./core.ts";
import type { AuthUser, Db, Deps, Lk, PollRow, QuestionRow } from "./deps.ts";

const env = (k: string) => Deno.env.get(k);

function must(k: string): string {
  const v = env(k);
  if (!v) throw new HttpError(503, `The server is missing ${k}. See .env.example.`);
  return v;
}

let admin: SupabaseClient | null = null;
const sb = () => (admin ??= createClient(must("SUPABASE_URL"), must("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } }));

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

const SOURCE_TO_ENUM: Record<TrackSourceName, TrackSource> = {
  camera: TrackSource.CAMERA,
  microphone: TrackSource.MICROPHONE,
  screen_share: TrackSource.SCREEN_SHARE,
  screen_share_audio: TrackSource.SCREEN_SHARE_AUDIO,
};
const ENUM_TO_SOURCE: Record<number, string> = {
  [TrackSource.CAMERA]: "camera",
  [TrackSource.MICROPHONE]: "microphone",
  [TrackSource.SCREEN_SHARE]: "screen_share",
  [TrackSource.SCREEN_SHARE_AUDIO]: "screen_share_audio",
};

const db: Db = {
  async getMeeting(id) {
    return check(await sb().from("meetings").select("*").eq("id", id).maybeSingle()) as MeetingRow | null;
  },
  async updateMeeting(id, patch) {
    return check(await sb().from("meetings").update(patch).eq("id", id).select("*").single()) as MeetingRow;
  },
  async createMeeting(row) {
    return check(await sb().from("meetings").insert(row).select("*").single()) as MeetingRow;
  },
  async getParticipant(meetingId, userId) {
    return check(await sb().from("meeting_participants").select("*").eq("meeting_id", meetingId).eq("user_id", userId).maybeSingle());
  },
  async upsertParticipant(row) {
    check(
      await sb()
        .from("meeting_participants")
        .upsert({ ...row, last_joined_at: new Date().toISOString() }, { onConflict: "meeting_id,user_id" }),
    );
  },
  async setParticipantStatus(meetingId, userIds, status) {
    if (!userIds.length) return;
    const rows = userIds.map((user_id) => ({ meeting_id: meetingId, user_id, status }));
    check(await sb().from("meeting_participants").upsert(rows, { onConflict: "meeting_id,user_id" }));
  },
  async displayName(userId) {
    const r = check(await sb().from("users").select("display_name").eq("id", userId).maybeSingle()) as { display_name: string } | null;
    return r?.display_name ?? "";
  },
  async listPolls(meetingId) {
    return check(await sb().from("polls").select("*").eq("meeting_id", meetingId).order("created_at")) as PollRow[];
  },
  async upsertPoll(p) {
    return check(await sb().from("polls").upsert(p).select("*").single()) as PollRow;
  },
  async deletePoll(meetingId, id) {
    check(await sb().from("polls").delete().eq("meeting_id", meetingId).eq("id", id));
  },
  async listAnswers(pollIds) {
    if (!pollIds.length) return [];
    return (check(await sb().from("poll_answers").select("poll_id,user_id,choice").in("poll_id", pollIds)) ?? []) as {
      poll_id: string;
      user_id: string;
      choice: number[];
    }[];
  },
  async upsertAnswer(pollId, userId, choice) {
    check(await sb().from("poll_answers").upsert({ poll_id: pollId, user_id: userId, choice, answered_at: new Date().toISOString() }));
  },
  async listQuestions(meetingId) {
    return check(await sb().from("questions").select("*").eq("meeting_id", meetingId).order("created_at")) as QuestionRow[];
  },
  async insertQuestion(q) {
    return check(await sb().from("questions").insert(q).select("*").single()) as QuestionRow;
  },
  async updateQuestion(meetingId, id, patch) {
    return check(await sb().from("questions").update(patch).eq("meeting_id", meetingId).eq("id", id).select("*").maybeSingle()) as QuestionRow | null;
  },
  async toggleVote(questionId, userId) {
    const del = check(await sb().from("question_votes").delete().eq("question_id", questionId).eq("user_id", userId).select("question_id"));
    if (!(del as unknown[]).length) check(await sb().from("question_votes").insert({ question_id: questionId, user_id: userId }));
  },
  async listVotes(questionIds) {
    if (!questionIds.length) return [];
    return (check(await sb().from("question_votes").select("question_id,user_id").in("question_id", questionIds)) ?? []) as {
      question_id: string;
      user_id: string;
    }[];
  },
  async aiUsage(userId, meetingId, now) {
    const day = new Date(now - 86_400_000).toISOString();
    const minute = new Date(now - 60_000).toISOString();
    const mine = check(await sb().from("ai_usage").select("input_tokens,output_tokens,created_at").eq("user_id", userId).gte("created_at", day)) as {
      input_tokens: number;
      output_tokens: number;
      created_at: string;
    }[];
    let meetingTokens = 0;
    if (meetingId) {
      const rows = check(await sb().from("ai_usage").select("input_tokens,output_tokens").eq("meeting_id", meetingId).gte("created_at", day)) as {
        input_tokens: number;
        output_tokens: number;
      }[];
      meetingTokens = rows.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0);
    }
    return {
      userTokensToday: mine.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0),
      userRequestsLastMinute: mine.filter((r) => r.created_at >= minute).length,
      meetingTokensToday: meetingTokens,
    };
  },
  async startAiUsage(row) {
    const r = check(await sb().from("ai_usage").insert(row).select("id").single()) as { id: number };
    return r.id;
  },
  async finishAiUsage(id, input, output, status) {
    check(await sb().from("ai_usage").update({ input_tokens: input, output_tokens: output, status }).eq("id", id));
  },
  async getBookingPage(id) {
    return check(await sb().from("booking_pages").select("id,owner_id,config").eq("id", id).maybeSingle());
  },
  async insertBooking(row) {
    check(await sb().from("bookings").insert(row));
  },
  async meetingTaken(hostId, startsAt) {
    const r = check(await sb().from("meetings").select("id").eq("host_id", hostId).eq("starts_at", startsAt).limit(1));
    return (r as unknown[]).length > 0;
  },
};

let rsc: RoomServiceClient | null = null;
const lkHost = () => must("LIVEKIT_URL").replace(/^ws/, "http");
const rooms = () => (rsc ??= new RoomServiceClient(lkHost(), must("LIVEKIT_API_KEY"), must("LIVEKIT_API_SECRET")));
const toPerm = (p: Permission) => ({
  canPublish: p.canPublish,
  canSubscribe: p.canSubscribe,
  canPublishData: p.canPublishData,
  canUpdateMetadata: p.canUpdateMetadata,
  canPublishSources: p.canPublishSources.map((s) => SOURCE_TO_ENUM[s]),
});

const lk: Lk = {
  get url() {
    return must("LIVEKIT_URL");
  },
  async ensureRoom(room, metadata, maxParticipants) {
    const existing = await rooms().listRooms([room]);
    if (!existing.length) await rooms().createRoom({ name: room, metadata, maxParticipants, emptyTimeout: 300, departureTimeout: 60 });
  },
  async setRoomMetadata(room, metadata) {
    await rooms().updateRoomMetadata(room, metadata);
  },
  async listRooms(prefix) {
    return (await rooms().listRooms()).filter((r) => r.name.startsWith(prefix)).map((r) => ({ name: r.name, participants: r.numParticipants }));
  },
  async listParticipants(room) {
    try {
      const list = await rooms().listParticipants(room);
      return list.map((p) => ({
        identity: p.identity,
        name: p.name,
        attributes: p.attributes ?? {},
        tracks: p.tracks.map((t) => ({ sid: t.sid, source: ENUM_TO_SOURCE[t.source] ?? "unknown", muted: t.muted })),
      }));
    } catch {
      return []; // room not created yet
    }
  },
  async muteTrack(room, identity, trackSid) {
    await rooms().mutePublishedTrack(room, identity, trackSid, true);
  },
  async removeParticipant(room, identity) {
    await rooms().removeParticipant(room, identity);
  },
  async updateParticipant(room, identity, u) {
    await rooms().updateParticipant(room, identity, {
      ...(u.permission ? { permission: toPerm(u.permission) } : {}),
      ...(u.attributes ? { attributes: u.attributes } : {}),
    });
  },
  async sendData(room, payload, identities) {
    const data = new TextEncoder().encode(JSON.stringify(payload));
    await rooms().sendData(room, data, DataPacket_Kind.RELIABLE, { topic: "server", ...(identities ? { destinationIdentities: identities } : {}) });
  },
  async deleteRoom(room) {
    await rooms().deleteRoom(room);
  },
  async mintToken(o) {
    const at = new AccessToken(must("LIVEKIT_API_KEY"), must("LIVEKIT_API_SECRET"), {
      identity: o.identity,
      name: o.name,
      ttl: o.ttlSeconds,
      attributes: o.attributes,
    });
    at.addGrant({ roomJoin: true, room: o.room, ...toPerm(o.permission), canUpdateOwnMetadata: o.permission.canUpdateMetadata });
    return await at.toJwt();
  },
};

async function auth(req: Request): Promise<AuthUser | null> {
  const h = req.headers.get("authorization") ?? "";
  const jwt = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!jwt) return null;
  const { data, error } = await sb().auth.getUser(jwt);
  if (error || !data.user) return null;
  return { id: data.user.id, isAnonymous: !!data.user.is_anonymous, email: data.user.email ?? null };
}

export const liveDeps: Deps = { auth, db, lk, env, fetch: (...a) => fetch(...a), now: () => Date.now() };
