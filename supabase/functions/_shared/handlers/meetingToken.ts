// POST /meeting-token  { meetingId, name, passcode?, deviceId, breakout? }
// Verifies the caller's session, decides their role from the database
// (meetings.host_id / co_host_ids), applies passcode / lock / waiting room / ban
// rules, and returns a signed LiveKit token whose permissions enforce them.

import {
  clampName,
  DEVICE_ID_RE,
  hashPasscode,
  HttpError,
  identityFor,
  isPrivileged,
  mayEnterBreakout,
  MEETING_ID_RE,
  permissionFor,
  publicState,
  roleOf,
  roomName,
  safeEqual,
  type AdmissionStatus,
} from "../core.ts";
import type { Deps } from "../deps.ts";
import { json, readJson, requireUser } from "../http.ts";
import { syncRoomState } from "./roomState.ts";

export async function meetingToken(req: Request, deps: Deps): Promise<Response> {
  const user = await requireUser(req, deps);
  const body = await readJson(req);
  const meetingId = String(body.meetingId ?? "");
  const deviceId = String(body.deviceId ?? "");
  const breakout = Number.isInteger(body.breakout) ? (body.breakout as number) : -1;
  if (!MEETING_ID_RE.test(meetingId)) throw new HttpError(400, "That meeting link isn't valid.");
  if (!DEVICE_ID_RE.test(deviceId)) throw new HttpError(400, "Missing device id.");
  const name = clampName(body.name);

  let meeting = await deps.db.getMeeting(meetingId);
  if (!meeting) throw new HttpError(404, "This meeting doesn't exist. Check the link.");
  const role = roleOf(meeting, user.id);

  if (meeting.ended_at) {
    if (role !== "host") throw new HttpError(410, "The host ended this meeting.");
    meeting = await deps.db.updateMeeting(meetingId, { ended_at: null, locked: false });
  }

  const existing = await deps.db.getParticipant(meetingId, user.id);
  if (existing?.status === "removed" && !isPrivileged(role)) throw new HttpError(403, "The host removed you from this meeting.");

  if (meeting.passcode_hash && !isPrivileged(role) && existing?.status !== "admitted") {
    const given = typeof body.passcode === "string" ? body.passcode : "";
    if (!given) throw new HttpError(401, "This meeting needs a passcode.");
    if (!safeEqual(await hashPasscode(meetingId, given), meeting.passcode_hash)) throw new HttpError(401, "Wrong passcode.");
  }

  let status: AdmissionStatus = "admitted";
  if (!isPrivileged(role) && existing?.status !== "admitted") {
    if (meeting.locked) throw new HttpError(423, "This meeting is locked. No one new can join.");
    if (meeting.waiting_room) status = "waiting";
  }

  if (breakout >= 0 && (status !== "admitted" || !mayEnterBreakout(role, user.id, meeting.breakout, breakout)))
    throw new HttpError(403, "You aren't assigned to that breakout room.");

  await deps.db.upsertParticipant({ meeting_id: meetingId, user_id: user.id, display_name: name, role, status });

  const room = roomName(meetingId, breakout);
  await syncRoomState(deps, meeting, role === "host" ? "all" : room);

  const identity = identityFor(user.id, deviceId);
  const token = await deps.lk.mintToken({
    identity,
    name,
    room,
    permission: permissionFor(role, status, meeting),
    attributes: { userId: user.id, role, waiting: status === "waiting" ? "1" : "0", guest: user.isAnonymous ? "1" : "0" },
    ttlSeconds: 6 * 3600,
  });

  return json({ token, url: deps.lk.url, identity, room, role, status, state: publicState(meeting) });
}
