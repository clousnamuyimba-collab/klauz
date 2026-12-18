// POST /book  { pageId, slot, name, email?, answers[] }
// A guest books a time on someone's booking page. The server checks the slot
// against the page's availability, creates a meeting owned by the page owner
// (so they're automatically its host on any device) and records the booking.

import { generateSlots, type BookingConfig } from "../booking.ts";
import { clampName, HttpError } from "../core.ts";
import type { Deps } from "../deps.ts";
import { json, readJson, requireUser } from "../http.ts";

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
export const newMeetingId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ALPHABET[b % ALPHABET.length]).join("");

export async function book(req: Request, deps: Deps): Promise<Response> {
  await requireUser(req, deps); // anonymous guest sessions are fine
  const body = await readJson(req);
  const page = await deps.db.getBookingPage(String(body.pageId ?? ""));
  if (!page) throw new HttpError(404, "This booking page doesn't exist.");
  const c = page.config as BookingConfig;
  const slot = Number(body.slot);
  const allowed = generateSlots(c, deps.now());
  if (!allowed.includes(slot)) throw new HttpError(409, "That time isn't available any more. Pick another.");
  const startsAt = new Date(slot).toISOString();
  if (await deps.db.meetingTaken(page.owner_id, startsAt)) throw new HttpError(409, "Someone just booked that time. Pick another.");

  const name = clampName(body.name);
  const answers = Array.isArray(body.answers) ? body.answers.map((a) => String(a ?? "").slice(0, 300)) : [];
  for (const [i, q] of (c.questions ?? []).entries()) if (q.required && !answers[i]?.trim()) throw new HttpError(400, `Please answer: ${q.label}`);
  const email = typeof body.email === "string" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email) ? body.email.slice(0, 120) : null;

  const meeting = await deps.db.createMeeting({
    id: newMeetingId(),
    host_id: page.owner_id,
    title: `${c.title}: ${c.hostName} & ${name}`.slice(0, 120),
    starts_at: startsAt,
    duration_min: c.durationMin,
  });
  await deps.db.insertBooking({ page_id: page.id, meeting_id: meeting.id, guest_name: name, guest_email: email, answers });
  return json({ ok: true, meetingId: meeting.id, startsAt, title: meeting.title, durationMin: c.durationMin });
}
