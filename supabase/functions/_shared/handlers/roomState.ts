import { publicState, roomName, type MeetingRow } from "../core.ts";
import type { Deps } from "../deps.ts";

/**
 * Push the meeting's public state into LiveKit room metadata.
 * "all" = main room plus every open breakout room; otherwise just that room
 * (created if needed, without overwriting newer metadata from the host).
 */
export async function syncRoomState(deps: Deps, m: MeetingRow, target: "all" | string) {
  const meta = JSON.stringify(publicState(m));
  if (target !== "all") {
    await deps.lk.ensureRoom(target, meta, m.max_participants);
    return;
  }
  await deps.lk.ensureRoom(roomName(m.id), meta, m.max_participants);
  await deps.lk.setRoomMetadata(roomName(m.id), meta);
  const rooms = await deps.lk.listRooms(`${m.id}__br`);
  await Promise.all(rooms.map((r) => deps.lk.setRoomMetadata(r.name, meta)));
}

/** All rooms (main + breakouts) that currently exist for a meeting. */
export async function meetingRooms(deps: Deps, meetingId: string): Promise<string[]> {
  const br = await deps.lk.listRooms(`${meetingId}__br`);
  return [roomName(meetingId), ...br.map((r) => r.name)];
}

/** Run async jobs with limited concurrency (1,000 participants → don't fire 1,000 requests at once). */
export async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<unknown>) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const x = items[i++];
      try {
        await fn(x);
      } catch (e) {
        console.error("pool job failed", e);
      }
    }
  });
  await Promise.all(workers);
}
