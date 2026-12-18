// Meetings stored in the database. Anyone with a session (anonymous guests
// included) can create one and is its host; row-level security keeps each
// person's meetings private to them and their co-hosts.
import { hashPasscode } from "../../supabase/functions/_shared/core.ts";
import { ApiError, ensureSession, supabase } from "./backend";
import { newMeetingId, randomCode } from "./ids";

export type MeetingSummary = {
  id: string;
  title: string;
  starts_at: string | null;
  duration_min: number;
  passcode: string | null;
  waiting_room: boolean;
  host_id: string;
  co_host_ids: string[];
  ended_at: string | null;
  created_at: string;
};

const COLS = "id,title,starts_at,duration_min,passcode,waiting_room,host_id,co_host_ids,ended_at,created_at";

export async function createMeeting(o: { title: string; startsAt?: Date | null; durationMin?: number; passcode?: boolean; waitingRoom?: boolean }): Promise<MeetingSummary> {
  if (!supabase) throw new ApiError(503, "KlauzMeet's server isn't connected yet.");
  const session = await ensureSession();
  const id = newMeetingId();
  const passcode = o.passcode ? randomCode(6) : null;
  const { data, error } = await supabase
    .from("meetings")
    .insert({
      id,
      host_id: session.user.id,
      title: o.title.trim().slice(0, 120) || "KlauzMeet meeting",
      starts_at: o.startsAt ? o.startsAt.toISOString() : null,
      duration_min: o.durationMin ?? 60,
      passcode,
      passcode_hash: passcode ? await hashPasscode(id, passcode) : null,
      waiting_room: !!o.waitingRoom,
    })
    .select(COLS)
    .single();
  if (error) throw new ApiError(400, error.message);
  return data as MeetingSummary;
}

export async function listMyMeetings(): Promise<MeetingSummary[]> {
  if (!supabase) return [];
  const session = await ensureSession();
  const uid = session.user.id;
  const { data, error } = await supabase
    .from("meetings")
    .select(COLS)
    .or(`host_id.eq.${uid},co_host_ids.cs.{${uid}}`)
    .order("starts_at", { ascending: true, nullsFirst: false })
    .limit(200);
  if (error) throw new ApiError(400, error.message);
  return (data ?? []) as MeetingSummary[];
}

export async function deleteMeeting(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("meetings").delete().eq("id", id);
  if (error) throw new ApiError(400, error.message);
}
