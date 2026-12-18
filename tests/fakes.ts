// In-memory stand-ins for Postgres and LiveKit, used to test the Edge Function handlers.
import type { AuthUser, Db, Deps, Lk, LkParticipant, ParticipantRow, PollRow, QuestionRow } from "../supabase/functions/_shared/deps.ts";
import { EMPTY_BREAKOUT, type MeetingRow, type Permission } from "../supabase/functions/_shared/core.ts";

export function makeMeeting(p: Partial<MeetingRow> & { id: string; host_id: string }): MeetingRow {
  return {
    co_host_ids: [],
    title: "Test",
    starts_at: null,
    duration_min: 60,
    passcode_hash: null,
    waiting_room: false,
    locked: false,
    allow_chat: true,
    allow_screen: true,
    allow_unmute: true,
    captions_for_all: false,
    spotlight: [],
    breakout: { ...EMPTY_BREAKOUT },
    max_participants: 1000,
    ended_at: null,
    ...p,
  };
}

export class FakeDb implements Db {
  meetings = new Map<string, MeetingRow>();
  participants = new Map<string, ParticipantRow>();
  polls: PollRow[] = [];
  answers: { poll_id: string; user_id: string; choice: number[] }[] = [];
  questions: QuestionRow[] = [];
  votes: { question_id: string; user_id: string }[] = [];
  ai: { id: number; user_id: string; meeting_id: string | null; input: number; output: number; status: string; at: number }[] = [];
  pages = new Map<string, { id: string; owner_id: string; config: unknown }>();
  bookings: unknown[] = [];
  now = () => Date.now();

  async getMeeting(id: string) {
    const m = this.meetings.get(id);
    return m ? structuredClone(m) : null;
  }
  async updateMeeting(id: string, patch: Partial<MeetingRow>) {
    const m = { ...this.meetings.get(id)!, ...patch };
    this.meetings.set(id, m);
    return structuredClone(m);
  }
  async createMeeting(row: Partial<MeetingRow> & { id: string; host_id: string; title: string }) {
    const m = makeMeeting(row);
    this.meetings.set(m.id, m);
    return structuredClone(m);
  }
  async getParticipant(mid: string, uid: string) {
    return this.participants.get(`${mid}/${uid}`) ?? null;
  }
  async upsertParticipant(r: ParticipantRow) {
    this.participants.set(`${r.meeting_id}/${r.user_id}`, { ...r });
  }
  async setParticipantStatus(mid: string, uids: string[], status: ParticipantRow["status"]) {
    for (const u of uids) {
      const k = `${mid}/${u}`;
      const prev = this.participants.get(k);
      this.participants.set(k, { meeting_id: mid, user_id: u, display_name: prev?.display_name ?? "", role: prev?.role ?? "participant", status });
    }
  }
  async displayName() {
    return "Someone";
  }
  async listPolls(mid: string) {
    return this.polls.filter((p) => p.meeting_id === mid);
  }
  async upsertPoll(p: PollRow) {
    this.polls = [...this.polls.filter((x) => x.id !== p.id), p];
    return p;
  }
  async deletePoll(mid: string, id: string) {
    this.polls = this.polls.filter((p) => !(p.meeting_id === mid && p.id === id));
  }
  async listAnswers(ids: string[]) {
    return this.answers.filter((a) => ids.includes(a.poll_id));
  }
  async upsertAnswer(poll_id: string, user_id: string, choice: number[]) {
    this.answers = [...this.answers.filter((a) => !(a.poll_id === poll_id && a.user_id === user_id)), { poll_id, user_id, choice }];
  }
  async listQuestions(mid: string) {
    return this.questions.filter((q) => q.meeting_id === mid);
  }
  async insertQuestion(q: Omit<QuestionRow, "id" | "created_at" | "answered" | "live" | "dismissed" | "answer">) {
    const row: QuestionRow = { ...q, id: crypto.randomUUID(), created_at: new Date(this.now()).toISOString(), answered: false, live: false, dismissed: false, answer: null };
    this.questions.push(row);
    return row;
  }
  async updateQuestion(mid: string, id: string, patch: Partial<QuestionRow>) {
    const q = this.questions.find((x) => x.meeting_id === mid && x.id === id);
    if (!q) return null;
    Object.assign(q, patch);
    return q;
  }
  async toggleVote(question_id: string, user_id: string) {
    const i = this.votes.findIndex((v) => v.question_id === question_id && v.user_id === user_id);
    if (i >= 0) this.votes.splice(i, 1);
    else this.votes.push({ question_id, user_id });
  }
  async listVotes(ids: string[]) {
    return this.votes.filter((v) => ids.includes(v.question_id));
  }
  async aiUsage(userId: string, meetingId: string | null, now: number) {
    const day = this.ai.filter((r) => r.at > now - 86_400_000);
    return {
      userTokensToday: day.filter((r) => r.user_id === userId).reduce((s, r) => s + r.input + r.output, 0),
      userRequestsLastMinute: day.filter((r) => r.user_id === userId && r.at > now - 60_000).length,
      meetingTokensToday: meetingId ? day.filter((r) => r.meeting_id === meetingId).reduce((s, r) => s + r.input + r.output, 0) : 0,
    };
  }
  async startAiUsage(row: { user_id: string; meeting_id: string | null; model: string }) {
    const id = this.ai.length + 1;
    this.ai.push({ id, user_id: row.user_id, meeting_id: row.meeting_id, input: 0, output: 0, status: "started", at: this.now() });
    return id;
  }
  async finishAiUsage(id: number, input: number, output: number, status: "done" | "error") {
    Object.assign(this.ai.find((r) => r.id === id)!, { input, output, status });
  }
  async getBookingPage(id: string) {
    return this.pages.get(id) ?? null;
  }
  async insertBooking(row: unknown) {
    this.bookings.push(row);
  }
  async meetingTaken(hostId: string, startsAt: string) {
    return [...this.meetings.values()].some((m) => m.host_id === hostId && m.starts_at === startsAt);
  }
}

export class FakeLk implements Lk {
  url = "wss://test.livekit.cloud";
  rooms = new Map<string, { metadata: string; participants: LkParticipant[] }>();
  log: string[] = [];
  data: { room: string; payload: unknown; identities?: string[] }[] = [];
  tokens: Parameters<Lk["mintToken"]>[0][] = [];
  perms = new Map<string, Permission>();

  join(room: string, identity: string, userId: string, extra: Partial<LkParticipant> = {}, attrs: Record<string, string> = {}) {
    const r = this.rooms.get(room) ?? { metadata: "", participants: [] };
    r.participants.push({
      identity,
      name: identity,
      attributes: { userId, role: "participant", waiting: "0", ...attrs },
      tracks: [
        { sid: `${identity}-mic`, source: "microphone", muted: false },
        { sid: `${identity}-cam`, source: "camera", muted: false },
      ],
      ...extra,
    });
    this.rooms.set(room, r);
  }
  async ensureRoom(room: string, metadata: string) {
    if (!this.rooms.has(room)) this.rooms.set(room, { metadata, participants: [] });
  }
  async setRoomMetadata(room: string, metadata: string) {
    this.rooms.get(room)!.metadata = metadata;
  }
  async listRooms(prefix: string) {
    return [...this.rooms.entries()].filter(([n]) => n.startsWith(prefix)).map(([name, r]) => ({ name, participants: r.participants.length }));
  }
  async listParticipants(room: string) {
    return structuredClone(this.rooms.get(room)?.participants ?? []);
  }
  async muteTrack(room: string, identity: string, sid: string) {
    this.log.push(`mute ${identity} ${sid}`);
    const t = this.rooms.get(room)!.participants.find((p) => p.identity === identity)!.tracks.find((t) => t.sid === sid)!;
    t.muted = true;
  }
  async removeParticipant(room: string, identity: string) {
    this.log.push(`remove ${identity}`);
    const r = this.rooms.get(room)!;
    r.participants = r.participants.filter((p) => p.identity !== identity);
  }
  async updateParticipant(room: string, identity: string, u: { permission?: Permission; attributes?: Record<string, string> }) {
    const p = this.rooms.get(room)!.participants.find((x) => x.identity === identity)!;
    if (u.attributes) Object.assign(p.attributes, u.attributes);
    if (u.permission) this.perms.set(identity, u.permission);
    this.log.push(`update ${identity}`);
  }
  async sendData(room: string, payload: unknown, identities?: string[]) {
    this.data.push({ room, payload, identities });
  }
  async deleteRoom(room: string) {
    this.rooms.delete(room);
    this.log.push(`delete ${room}`);
  }
  async mintToken(o: Parameters<Lk["mintToken"]>[0]) {
    this.tokens.push(o);
    return `token-for-${o.identity}`;
  }
}

export function makeDeps(opts: { users?: Record<string, AuthUser>; env?: Record<string, string>; fetch?: typeof fetch; now?: () => number } = {}) {
  const db = new FakeDb();
  const lk = new FakeLk();
  const now = opts.now ?? (() => Date.now());
  db.now = now;
  const deps: Deps = {
    async auth(req) {
      const t = req.headers.get("authorization")?.replace("Bearer ", "") ?? "";
      return opts.users?.[t] ?? null;
    },
    db,
    lk,
    env: (k) => opts.env?.[k],
    fetch: opts.fetch ?? (async () => new Response("no network in tests", { status: 599 })),
    now,
  };
  return { deps, db, lk };
}

export const post = (token: string, body: unknown) =>
  new Request("https://fn.test/x", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
