// Interfaces the request handlers depend on. Production wiring lives in
// live.ts (Supabase + LiveKit server SDK); tests use in-memory fakes.

import type { AdmissionStatus, Breakout, IceServer, MeetingRow, Permission, Role } from "./core.ts";

export type AuthUser = { id: string; isAnonymous: boolean; email?: string | null; name?: string };

export type ParticipantRow = {
  meeting_id: string;
  user_id: string;
  display_name: string;
  role: Role;
  status: AdmissionStatus;
};

export type PollRow = {
  id: string;
  meeting_id: string;
  question: string;
  options: string[];
  multi: boolean;
  quiz: boolean;
  correct: number[];
  anonymous: boolean;
  status: "draft" | "open" | "closed";
  shared: boolean;
  created_at?: string;
};

export type QuestionRow = {
  id: string;
  meeting_id: string;
  user_id: string;
  display_name: string;
  text: string;
  anonymous: boolean;
  answered: boolean;
  live: boolean;
  dismissed: boolean;
  answer: string | null;
  created_at: string;
};

export interface Db {
  getMeeting(id: string): Promise<MeetingRow | null>;
  updateMeeting(id: string, patch: Partial<MeetingRow>): Promise<MeetingRow>;
  createMeeting(row: Partial<MeetingRow> & { id: string; host_id: string; title: string }): Promise<MeetingRow>;
  getParticipant(meetingId: string, userId: string): Promise<ParticipantRow | null>;
  upsertParticipant(row: ParticipantRow): Promise<void>;
  setParticipantStatus(meetingId: string, userIds: string[], status: AdmissionStatus): Promise<void>;
  displayName(userId: string): Promise<string>;

  listPolls(meetingId: string): Promise<PollRow[]>;
  upsertPoll(p: PollRow): Promise<PollRow>;
  deletePoll(meetingId: string, id: string): Promise<void>;
  listAnswers(pollIds: string[]): Promise<{ poll_id: string; user_id: string; choice: number[] }[]>;
  upsertAnswer(pollId: string, userId: string, choice: number[]): Promise<void>;

  listQuestions(meetingId: string): Promise<QuestionRow[]>;
  insertQuestion(q: Omit<QuestionRow, "id" | "created_at" | "answered" | "live" | "dismissed" | "answer">): Promise<QuestionRow>;
  updateQuestion(meetingId: string, id: string, patch: Partial<QuestionRow>): Promise<QuestionRow | null>;
  toggleVote(questionId: string, userId: string): Promise<void>;
  listVotes(questionIds: string[]): Promise<{ question_id: string; user_id: string }[]>;

  aiUsage(userId: string, meetingId: string | null, now: number): Promise<{ userTokensToday: number; userRequestsLastMinute: number; meetingTokensToday: number }>;
  startAiUsage(row: { user_id: string; meeting_id: string | null; model: string }): Promise<number>;
  finishAiUsage(id: number, inputTokens: number, outputTokens: number, status: "done" | "error"): Promise<void>;

  getBookingPage(id: string): Promise<{ id: string; owner_id: string; config: unknown } | null>;
  insertBooking(row: { page_id: string; meeting_id: string; guest_name: string; guest_email: string | null; answers: string[] }): Promise<void>;
  meetingTaken(hostId: string, startsAt: string): Promise<boolean>;
}

export type LkParticipant = {
  identity: string;
  name: string;
  attributes: Record<string, string>;
  tracks: { sid: string; source: string; muted: boolean }[];
};

export interface Lk {
  url: string;
  ensureRoom(room: string, metadata: string, maxParticipants: number): Promise<void>;
  setRoomMetadata(room: string, metadata: string): Promise<void>;
  listRooms(prefix: string): Promise<{ name: string; participants: number }[]>;
  listParticipants(room: string): Promise<LkParticipant[]>;
  muteTrack(room: string, identity: string, trackSid: string): Promise<void>;
  removeParticipant(room: string, identity: string): Promise<void>;
  updateParticipant(room: string, identity: string, update: { permission?: Permission; attributes?: Record<string, string> }): Promise<void>;
  sendData(room: string, payload: unknown, identities?: string[]): Promise<void>;
  deleteRoom(room: string): Promise<void>;
  mintToken(o: {
    identity: string;
    name: string;
    room: string;
    permission: Permission;
    attributes: Record<string, string>;
    ttlSeconds: number;
  }): Promise<string>;
}

export interface Deps {
  auth(req: Request): Promise<AuthUser | null>;
  db: Db;
  lk: Lk;
  env(key: string): string | undefined;
  fetch: typeof fetch;
  now(): number;
}

export type { Breakout, IceServer, MeetingRow };
