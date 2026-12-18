// POST /host-action  { meetingId, action, ...args }
// Every host control is checked here against meetings.host_id / co_host_ids
// (never against anything the browser says) and then carried out through the
// LiveKit server API, so participants can't fake host powers.

import {
  HttpError,
  isPrivileged,
  MEETING_ID_RE,
  mayPerform,
  permissionFor,
  publicState,
  roleOf,
  sanitizeBreakout,
  sanitizeSettings,
  userIdOfIdentity,
  type MeetingRow,
  type Role,
} from "../core.ts";
import type { Deps, LkParticipant } from "../deps.ts";
import { json, readJson, requireUser } from "../http.ts";
import { meetingRooms, pool, syncRoomState } from "./roomState.ts";

type Located = { room: string; p: LkParticipant };

export async function hostAction(req: Request, deps: Deps): Promise<Response> {
  const user = await requireUser(req, deps);
  const body = await readJson(req);
  const meetingId = String(body.meetingId ?? "");
  const action = String(body.action ?? "");
  if (!MEETING_ID_RE.test(meetingId)) throw new HttpError(400, "Invalid meeting.");
  let m = await deps.db.getMeeting(meetingId);
  if (!m) throw new HttpError(404, "Meeting not found.");
  const myRole = roleOf(m, user.id);
  if (!mayPerform(myRole, action))
    throw new HttpError(403, myRole === "participant" ? "Only the host or a co-host can do that." : "Only the host can do that.");

  const lk = deps.lk;
  const everyone = async (): Promise<Located[]> => {
    const rooms = await meetingRooms(deps, meetingId);
    const lists = await Promise.all(rooms.map(async (room) => (await lk.listParticipants(room)).map((p) => ({ room, p }))));
    return lists.flat();
  };
  const roleOfP = (mm: MeetingRow, p: LkParticipant): Role => roleOf(mm, p.attributes.userId || userIdOfIdentity(p.identity));
  const byIdentity = async (identity: unknown) => {
    if (typeof identity !== "string" || !identity) throw new HttpError(400, "Pick a participant.");
    const hit = (await everyone()).find((x) => x.p.identity === identity);
    if (!hit) throw new HttpError(404, "That participant has left.");
    return hit;
  };
  const byUser = async (userId: unknown) => {
    if (typeof userId !== "string" || !userId) throw new HttpError(400, "Pick a participant.");
    return (await everyone()).filter((x) => (x.p.attributes.userId || userIdOfIdentity(x.p.identity)) === userId);
  };
  const muteSources = (x: Located, sources: string[]) =>
    Promise.all(x.p.tracks.filter((t) => sources.includes(t.source) && !t.muted).map((t) => lk.muteTrack(x.room, x.p.identity, t.sid)));
  const refreshPermissions = async (mm: MeetingRow, list: Located[]) =>
    pool(list, 20, async (x) => {
      const r = roleOfP(mm, x.p);
      const waiting = x.p.attributes.waiting === "1";
      await lk.updateParticipant(x.room, x.p.identity, {
        permission: permissionFor(r, waiting ? "waiting" : "admitted", mm),
        attributes: { role: r },
      });
    });

  switch (action) {
    case "mute":
      await muteSources(await byIdentity(body.identity), ["microphone"]);
      break;
    case "stopVideo":
      await muteSources(await byIdentity(body.identity), ["camera"]);
      break;
    case "stopShare":
      await muteSources(await byIdentity(body.identity), ["screen_share", "screen_share_audio"]);
      break;
    case "askUnmute": {
      const x = await byIdentity(body.identity);
      await lk.sendData(x.room, { type: "cmd", cmd: "askUnmute" }, [x.p.identity]);
      break;
    }
    case "muteAll":
      await pool((await everyone()).filter((x) => !isPrivileged(roleOfP(m!, x.p))), 20, (x) => muteSources(x, ["microphone"]));
      break;
    case "lowerHand": {
      const x = await byIdentity(body.identity);
      await lk.updateParticipant(x.room, x.p.identity, { attributes: { hand: "" } });
      break;
    }
    case "lowerAllHands":
      await pool((await everyone()).filter((x) => x.p.attributes.hand), 20, (x) => lk.updateParticipant(x.room, x.p.identity, { attributes: { hand: "" } }));
      break;
    case "remove": {
      const userId = String(body.userId ?? "");
      if (userId === m.host_id) throw new HttpError(400, "The host can't be removed.");
      if (roleOf(m, userId) === "cohost" && myRole !== "host") throw new HttpError(403, "Only the host can remove a co-host.");
      await deps.db.setParticipantStatus(meetingId, [userId], "removed");
      const hits = await byUser(userId);
      await pool(hits, 10, async (x) => {
        await lk.sendData(x.room, { type: "cmd", cmd: "removed" }, [x.p.identity]);
        await lk.removeParticipant(x.room, x.p.identity);
      });
      break;
    }
    case "admit":
    case "admitAll": {
      const all = await everyone();
      const waiting = all.filter((x) => x.p.attributes.waiting === "1");
      const ids = action === "admitAll" ? null : new Set((Array.isArray(body.userIds) ? body.userIds : []).map(String));
      const chosen = waiting.filter((x) => !ids || ids.has(x.p.attributes.userId || userIdOfIdentity(x.p.identity)));
      await deps.db.setParticipantStatus(meetingId, [...new Set(chosen.map((x) => x.p.attributes.userId || userIdOfIdentity(x.p.identity)))], "admitted");
      await pool(chosen, 20, (x) =>
        lk.updateParticipant(x.room, x.p.identity, {
          permission: permissionFor(roleOfP(m!, x.p), "admitted", m!),
          attributes: { waiting: "0" },
        }),
      );
      return json({ ok: true, admitted: chosen.length });
    }
    case "spotlight": {
      const list = Array.isArray(body.identities) ? body.identities.filter((x): x is string => typeof x === "string").slice(0, 2) : [];
      m = await deps.db.updateMeeting(meetingId, { spotlight: list });
      await syncRoomState(deps, m, "all");
      break;
    }
    case "settings":
    case "suspend": {
      const patch =
        action === "suspend"
          ? { allow_chat: false, allow_screen: false, allow_unmute: false, locked: true }
          : sanitizeSettings((body.settings ?? {}) as Record<string, unknown>);
      const turningOnGate = (patch.waiting_room && !m.waiting_room) || (patch.locked && !m.locked);
      const permsChanged = ["allow_chat", "allow_screen", "allow_unmute"].some(
        (k) => k in patch && (patch as Record<string, unknown>)[k] !== (m as unknown as Record<string, unknown>)[k],
      );
      m = await deps.db.updateMeeting(meetingId, patch);
      const all = await everyone();
      if (turningOnGate) {
        // Everyone already inside stays admitted if they reconnect.
        const inside = all.filter((x) => x.p.attributes.waiting !== "1").map((x) => x.p.attributes.userId || userIdOfIdentity(x.p.identity));
        await deps.db.setParticipantStatus(meetingId, [...new Set(inside)], "admitted");
      }
      if (permsChanged) await refreshPermissions(m, all.filter((x) => !isPrivileged(roleOfP(m!, x.p))));
      if (action === "suspend")
        await pool(all.filter((x) => !isPrivileged(roleOfP(m!, x.p))), 20, (x) =>
          muteSources(x, ["microphone", "camera", "screen_share", "screen_share_audio"]),
        );
      await syncRoomState(deps, m, "all");
      break;
    }
    case "breakoutOpen": {
      m = await deps.db.updateMeeting(meetingId, { breakout: sanitizeBreakout(body as Record<string, unknown>, deps.now()) });
      await syncRoomState(deps, m, "all");
      break;
    }
    case "breakoutClose": {
      m = await deps.db.updateMeeting(meetingId, { breakout: { ...m.breakout, open: false, endsAt: 0 } });
      await syncRoomState(deps, m, "all");
      break;
    }
    case "breakoutBroadcast": {
      const text = String(body.text ?? "").trim().slice(0, 300);
      if (!text) throw new HttpError(400, "Type a message.");
      m = await deps.db.updateMeeting(meetingId, { breakout: { ...m.breakout, broadcast: { text, at: deps.now() } } });
      await syncRoomState(deps, m, "all");
      break;
    }
    case "breakoutMove": {
      const userId = String(body.userId ?? "");
      const room = Number(body.room);
      if (!m.breakout.open || !Number.isInteger(room) || room < -1 || room >= m.breakout.rooms.length) throw new HttpError(400, "Pick a room.");
      const assign = { ...m.breakout.assign };
      if (room === -1) delete assign[userId];
      else assign[userId] = room;
      m = await deps.db.updateMeeting(meetingId, { breakout: { ...m.breakout, assign } });
      await syncRoomState(deps, m, "all");
      break;
    }
    case "roomsStatus": {
      const all = await everyone();
      const rooms: Record<string, { name: string; identity: string; userId: string }[]> = {};
      for (const x of all) (rooms[x.room] ??= []).push({ name: x.p.name, identity: x.p.identity, userId: x.p.attributes.userId || userIdOfIdentity(x.p.identity) });
      return json({ ok: true, rooms });
    }
    case "setCohost": {
      const userId = String(body.userId ?? "");
      if (userId === m.host_id) throw new HttpError(400, "That's already the host.");
      const on = !!body.on;
      const set = new Set(m.co_host_ids);
      if (on) set.add(userId);
      else set.delete(userId);
      m = await deps.db.updateMeeting(meetingId, { co_host_ids: [...set] });
      await deps.db.setParticipantStatus(meetingId, [userId], "admitted");
      await refreshPermissions(m, await byUser(userId));
      await syncRoomState(deps, m, "all");
      break;
    }
    case "makeHost": {
      // Hand the meeting to anyone: they become host, the old host becomes a co-host.
      const userId = String(body.userId ?? "");
      if (!userId || userId === m.host_id) throw new HttpError(400, "Pick someone else.");
      const hits = await byUser(userId);
      if (!hits.length) throw new HttpError(404, "That person isn't in the meeting.");
      const oldHost = m.host_id;
      const cohosts = new Set(m.co_host_ids);
      cohosts.delete(userId);
      cohosts.add(oldHost);
      m = await deps.db.updateMeeting(meetingId, { host_id: userId, co_host_ids: [...cohosts] });
      await deps.db.setParticipantStatus(meetingId, [userId], "admitted");
      await refreshPermissions(m, [...hits, ...(await byUser(oldHost))]);
      await syncRoomState(deps, m, "all");
      break;
    }
    case "end": {
      const rooms = await meetingRooms(deps, meetingId);
      await Promise.all(rooms.map((r) => lk.sendData(r, { type: "cmd", cmd: "ended" }).catch(() => {})));
      m = await deps.db.updateMeeting(meetingId, { ended_at: new Date(deps.now()).toISOString(), breakout: { ...m.breakout, open: false } });
      await Promise.all(rooms.map((r) => lk.deleteRoom(r).catch(() => {})));
      return json({ ok: true, state: publicState(m) });
    }
    default:
      throw new HttpError(400, "Unknown action.");
  }
  return json({ ok: true, state: publicState(m) });
}
