import { beforeEach, describe, expect, it } from "vitest";
import { makeDeps, makeMeeting, post } from "./fakes.ts";
import { meetingToken } from "../supabase/functions/_shared/handlers/meetingToken.ts";
import { hostAction } from "../supabase/functions/_shared/handlers/hostAction.ts";
import { fetchIceServers, iceServers, _resetIceCache } from "../supabase/functions/_shared/handlers/iceServers.ts";
import { klauzAi } from "../supabase/functions/_shared/handlers/klauzAi.ts";
import { engage } from "../supabase/functions/_shared/handlers/engage.ts";
import { book } from "../supabase/functions/_shared/handlers/book.ts";
import { serveHandler } from "../supabase/functions/_shared/http.ts";
import { hashPasscode, parsePublicState, permissionFor, planGallery, type TileCandidate } from "../supabase/functions/_shared/core.ts";

const USERS = {
  host: { id: "u-host", isAnonymous: false },
  co: { id: "u-co", isAnonymous: false },
  amina: { id: "u-amina", isAnonymous: true },
  brian: { id: "u-brian", isAnonymous: true },
};
const MID = "abcdefghjk";

function setup(meeting: Partial<Parameters<typeof makeMeeting>[0]> = {}, extra: Parameters<typeof makeDeps>[0] = {}) {
  const t = makeDeps({ users: USERS, ...extra });
  t.db.meetings.set(MID, makeMeeting({ id: MID, host_id: "u-host", co_host_ids: ["u-co"], ...meeting }));
  const call = (handler: typeof meetingToken, token: string, body: unknown) => serveHandler(handler, t.deps)(post(token, body));
  return { ...t, call };
}

describe("meeting-token", () => {
  it("rejects calls without a session", async () => {
    const { call } = setup();
    const r = await call(meetingToken, "nobody", { meetingId: MID, deviceId: "dev1", name: "X" });
    expect(r.status).toBe(401);
  });

  it("gives the host full powers from any device, verified by user id", async () => {
    const { call, lk } = setup({ waiting_room: true, locked: true, passcode_hash: "x" });
    const r = await call(meetingToken, "host", { meetingId: MID, deviceId: "phone1", name: "Clous" });
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(j.role).toBe("host");
    expect(j.status).toBe("admitted");
    expect(j.identity).toBe("u-host.phone1");
    const tok = lk.tokens.at(-1)!;
    expect(tok.permission.canPublishSources).toContain("screen_share");
    expect(tok.attributes.role).toBe("host");
    expect(parsePublicState(lk.rooms.get(MID)!.metadata)!.hostId).toBe("u-host");
  });

  it("checks the passcode for participants", async () => {
    const pass = await hashPasscode(MID, "1234");
    const { call } = setup({ passcode_hash: pass });
    expect((await call(meetingToken, "amina", { meetingId: MID, deviceId: "dev1", name: "Amina" })).status).toBe(401);
    expect((await call(meetingToken, "amina", { meetingId: MID, deviceId: "dev1", name: "Amina", passcode: "9999" })).status).toBe(401);
    expect((await call(meetingToken, "amina", { meetingId: MID, deviceId: "dev1", name: "Amina", passcode: "1234" })).status).toBe(200);
  });

  it("puts participants in the waiting room with no media permissions", async () => {
    const { call, lk } = setup({ waiting_room: true });
    const j = await (await call(meetingToken, "amina", { meetingId: MID, deviceId: "dev1", name: "Amina" })).json();
    expect(j.status).toBe("waiting");
    const p = lk.tokens.at(-1)!.permission;
    expect(p.canSubscribe).toBe(false);
    expect(p.canPublish).toBe(false);
  });

  it("refuses new people when locked, and removed people always", async () => {
    const { call, db } = setup({ locked: true });
    expect((await call(meetingToken, "amina", { meetingId: MID, deviceId: "dev1", name: "A" })).status).toBe(423);
    await db.setParticipantStatus(MID, ["u-brian"], "removed");
    db.meetings.get(MID)!.locked = false;
    expect((await call(meetingToken, "brian", { meetingId: MID, deviceId: "dev1", name: "B" })).status).toBe(403);
  });

  it("enforces 'can't unmute' and 'can't share' in the token itself", async () => {
    const { call, lk } = setup({ allow_unmute: false, allow_screen: false });
    await call(meetingToken, "amina", { meetingId: MID, deviceId: "dev1", name: "A" });
    expect(lk.tokens.at(-1)!.permission.canPublishSources).toEqual(["camera"]);
  });

  it("only lets people into breakout rooms they're assigned to", async () => {
    const { call } = setup({ breakout: { open: true, rooms: ["A", "B"], assign: { "u-amina": 1 }, selfSelect: false, endsAt: 0, broadcast: null } });
    expect((await call(meetingToken, "amina", { meetingId: MID, deviceId: "d1", name: "A", breakout: 0 })).status).toBe(403);
    const ok = await call(meetingToken, "amina", { meetingId: MID, deviceId: "d1", name: "A", breakout: 1 });
    expect((await ok.json()).room).toBe(`${MID}__br1`);
  });

  it("ended meetings: guests are told, the host reopens it", async () => {
    const { call } = setup({ ended_at: new Date().toISOString() });
    expect((await call(meetingToken, "amina", { meetingId: MID, deviceId: "d1", name: "A" })).status).toBe(410);
    expect((await call(meetingToken, "host", { meetingId: MID, deviceId: "d1", name: "H" })).status).toBe(200);
    expect((await call(meetingToken, "amina", { meetingId: MID, deviceId: "d1", name: "A" })).status).toBe(200);
  });
});

describe("host-action (server-enforced)", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
    t.lk.join(MID, "u-host.d1", "u-host", {}, { role: "host" });
    t.lk.join(MID, "u-co.d1", "u-co", {}, { role: "cohost" });
    t.lk.join(MID, "u-amina.d1", "u-amina");
    t.lk.join(MID, "u-brian.d1", "u-brian");
    t.lk.join(MID, "u-brian.d2", "u-brian"); // Brian on two devices
  });

  it("participants can't use host controls (spoofing blocked)", async () => {
    const r = await t.call(hostAction, "amina", { meetingId: MID, action: "muteAll" });
    expect(r.status).toBe(403);
    expect(t.lk.log).toEqual([]);
  });

  it("co-hosts can moderate but can't end, transfer or assign co-hosts", async () => {
    expect((await t.call(hostAction, "co", { meetingId: MID, action: "mute", identity: "u-amina.d1" })).status).toBe(200);
    for (const action of ["end", "makeHost", "setCohost"])
      expect((await t.call(hostAction, "co", { meetingId: MID, action, userId: "u-amina" })).status).toBe(403);
  });

  it("mute all mutes everyone except hosts", async () => {
    await t.call(hostAction, "host", { meetingId: MID, action: "muteAll" });
    expect(t.lk.log.filter((l) => l.startsWith("mute")).sort()).toEqual([
      "mute u-amina.d1 u-amina.d1-mic",
      "mute u-brian.d1 u-brian.d1-mic",
      "mute u-brian.d2 u-brian.d2-mic",
    ]);
  });

  it("remove kicks every device and bans the account", async () => {
    await t.call(hostAction, "host", { meetingId: MID, action: "remove", userId: "u-brian" });
    expect(t.lk.log).toContain("remove u-brian.d1");
    expect(t.lk.log).toContain("remove u-brian.d2");
    expect((await t.db.getParticipant(MID, "u-brian"))!.status).toBe("removed");
    expect((await t.call(meetingToken, "brian", { meetingId: MID, deviceId: "d3", name: "B" })).status).toBe(403);
  });

  it("admit grants media permissions to waiting people", async () => {
    t.lk.rooms.get(MID)!.participants.find((p) => p.identity === "u-amina.d1")!.attributes.waiting = "1";
    await t.call(hostAction, "host", { meetingId: MID, action: "admit", userIds: ["u-amina"] });
    expect(t.lk.perms.get("u-amina.d1")!.canSubscribe).toBe(true);
    expect((await t.db.getParticipant(MID, "u-amina"))!.status).toBe("admitted");
  });

  it("turning off unmute updates live permissions for participants only", async () => {
    await t.call(hostAction, "host", { meetingId: MID, action: "settings", settings: { allow_unmute: false, bogus: 1 } });
    expect(t.lk.perms.get("u-amina.d1")!.canPublishSources).not.toContain("microphone");
    expect(t.lk.perms.has("u-host.d1")).toBe(false);
    expect(parsePublicState(t.lk.rooms.get(MID)!.metadata)!.allowUnmute).toBe(false);
  });

  it("anyone can be made host; the old host becomes a co-host", async () => {
    const r = await t.call(hostAction, "host", { meetingId: MID, action: "makeHost", userId: "u-amina" });
    expect(r.status).toBe(200);
    const m = t.db.meetings.get(MID)!;
    expect(m.host_id).toBe("u-amina");
    expect(m.co_host_ids).toContain("u-host");
    expect(t.lk.rooms.get(MID)!.participants.find((p) => p.identity === "u-amina.d1")!.attributes.role).toBe("host");
    // the new host now has host-only powers; the old host doesn't
    expect((await t.call(hostAction, "amina", { meetingId: MID, action: "setCohost", userId: "u-brian", on: true })).status).toBe(200);
    expect((await t.call(hostAction, "host", { meetingId: MID, action: "end" })).status).toBe(403);
  });

  it("end deletes all rooms and marks the meeting ended", async () => {
    t.lk.join(`${MID}__br0`, "u-amina.d9", "u-amina");
    await t.call(hostAction, "host", { meetingId: MID, action: "end" });
    expect(t.lk.rooms.size).toBe(0);
    expect(t.db.meetings.get(MID)!.ended_at).toBeTruthy();
  });

  it("breakout rooms: open, move, close", async () => {
    await t.call(hostAction, "host", { meetingId: MID, action: "breakoutOpen", rooms: ["A", "B"], assign: { "u-amina": 1, "u-x": 9 }, minutes: 10 });
    let b = t.db.meetings.get(MID)!.breakout;
    expect(b.open).toBe(true);
    expect(b.assign).toEqual({ "u-amina": 1 });
    expect(b.endsAt).toBeGreaterThan(Date.now());
    await t.call(hostAction, "host", { meetingId: MID, action: "breakoutMove", userId: "u-brian", room: 0 });
    expect(t.db.meetings.get(MID)!.breakout.assign["u-brian"]).toBe(0);
    await t.call(hostAction, "host", { meetingId: MID, action: "breakoutClose" });
    b = t.db.meetings.get(MID)!.breakout;
    expect(b.open).toBe(false);
  });
});

describe("ice-servers", () => {
  beforeEach(() => _resetIceCache());
  it("fetches short-lived Cloudflare credentials server-side and drops port 53", async () => {
    let calls = 0;
    const { deps } = makeDeps({
      users: USERS,
      env: { TURN_PROVIDER: "cloudflare", CLOUDFLARE_TURN_KEY_ID: "kid", CLOUDFLARE_TURN_KEY_API_TOKEN: "secret" },
      fetch: (async (url: string, init: RequestInit) => {
        calls++;
        expect(url).toContain("/v1/turn/keys/kid/credentials/generate-ice-servers");
        expect((init.headers as Record<string, string>).authorization).toBe("Bearer secret");
        return new Response(
          JSON.stringify({
            iceServers: {
              urls: ["stun:stun.cloudflare.com:3478", "turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"],
              username: "u",
              credential: "c",
            },
          }),
        );
      }) as unknown as typeof fetch,
    });
    const r = await serveHandler(iceServers, deps)(post("amina", {}));
    const j = await r.json();
    expect(j.provider).toBe("cloudflare");
    expect(j.strictNetworkReady).toBe(true);
    expect(JSON.stringify(j.iceServers)).not.toContain(":53");
    expect(JSON.stringify(j)).not.toContain("secret");
    await fetchIceServers(deps); // cached
    expect(calls).toBe(1);
  });
  it("supports Metered", async () => {
    const { deps } = makeDeps({
      users: USERS,
      env: { TURN_PROVIDER: "metered", METERED_DOMAIN: "x.metered.live", METERED_API_KEY: "k" },
      fetch: (async (url: string) => {
        expect(url).toBe("https://x.metered.live/api/v1/turn/credentials?apiKey=k");
        return new Response(JSON.stringify([{ urls: "turn:global.relay.metered.ca:443?transport=tcp", username: "a", credential: "b" }]));
      }) as unknown as typeof fetch,
    });
    const j = await fetchIceServers(deps);
    expect(j.iceServers).toHaveLength(1);
  });
  it("falls back to public STUN when no TURN provider is set", async () => {
    const { deps } = makeDeps({ users: USERS });
    expect((await fetchIceServers(deps)).provider).toBe("none");
  });
  it("requires a session", async () => {
    const { deps } = makeDeps({ users: USERS });
    expect((await serveHandler(iceServers, deps)(post("nobody", {}))).status).toBe(401);
  });
});

function sse(events: unknown[]): Response {
  const body = events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}
async function readSse(r: Response) {
  const text = await r.text();
  return text
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => JSON.parse(l.slice(6)));
}

describe("klauz-ai", () => {
  const upstream = () =>
    sse([
      { type: "message_start", message: { usage: { input_tokens: 120 } } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "Hello " } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "there" } },
      { type: "message_delta", usage: { output_tokens: 7 } },
      { type: "message_stop" },
    ]);

  it("streams Claude's answer and records token usage", async () => {
    let sentKey = "";
    const t = setup({}, {
      env: { ANTHROPIC_API_KEY: "sk-server" },
      fetch: (async (_u: string, init: RequestInit) => {
        sentKey = (init.headers as Record<string, string>)["x-api-key"];
        const b = JSON.parse(String(init.body));
        expect(b.stream).toBe(true);
        expect(b.messages[0].content).toContain("<meeting_record>");
        return upstream();
      }) as unknown as typeof fetch,
    });
    await t.db.setParticipantStatus(MID, ["u-amina"], "admitted");
    const r = await t.call(klauzAi, "amina", { meetingId: MID, mode: "catchup", context: "Host: hi" });
    expect(r.headers.get("content-type")).toContain("text/event-stream");
    const events = await readSse(r);
    expect(events.filter((e) => e.t).map((e) => e.t).join("")).toBe("Hello there");
    expect(events.at(-1)).toEqual({ done: true, usage: { input: 120, output: 7 } });
    expect(sentKey).toBe("sk-server");
    expect(t.db.ai[0]).toMatchObject({ input: 120, output: 7, status: "done", meeting_id: MID });
  });

  it("only admitted participants can spend a meeting's AI budget", async () => {
    const t = setup({}, { env: { ANTHROPIC_API_KEY: "k" }, fetch: (async () => upstream()) as unknown as typeof fetch });
    expect((await t.call(klauzAi, "brian", { meetingId: MID, mode: "catchup" })).status).toBe(403);
  });

  it("rate-limits per user per minute and per day (guests lower)", async () => {
    const t = setup({}, { env: { ANTHROPIC_API_KEY: "k", AI_USER_REQUESTS_PER_MINUTE: "2", AI_GUEST_DAILY_TOKENS: "100" }, fetch: (async () => upstream()) as unknown as typeof fetch });
    const ask = () => t.call(klauzAi, "amina", { mode: "ask", question: "hi" });
    expect((await ask()).status).toBe(200);
    // the first call used 127 tokens > guest daily cap of 100
    const r = await ask();
    expect(r.status).toBe(429);
    expect((await r.json()).error).toContain("Sign in");
  });

  it("says when the server has no key", async () => {
    const t = setup();
    expect((await t.call(klauzAi, "amina", { mode: "ask", question: "x" })).status).toBe(503);
  });
});

describe("engage: polls & Q&A", () => {
  it("results stay hidden until shared; quizzes are graded on the server", async () => {
    const t = setup();
    await t.db.setParticipantStatus(MID, ["u-amina", "u-brian"], "admitted");
    const save = await t.call(engage, "host", {
      meetingId: MID,
      op: "pollSave",
      poll: { question: "2+2?", options: ["3", "4"], quiz: true, correct: [1], status: "open" },
    });
    const pollId = (await save.json()).poll.id;
    expect((await t.call(engage, "amina", { meetingId: MID, op: "pollSave", poll: { question: "x", options: ["a", "b"] } })).status).toBe(403);
    await t.call(engage, "amina", { meetingId: MID, op: "pollAnswer", pollId, choice: [1] });
    await t.call(engage, "brian", { meetingId: MID, op: "pollAnswer", pollId, choice: [0] });
    expect((await t.call(engage, "brian", { meetingId: MID, op: "pollAnswer", pollId, choice: [7] })).status).toBe(400);

    let s = await (await t.call(engage, "amina", { meetingId: MID, op: "state" })).json();
    expect(s.polls[0].counts).toBeNull();
    expect(s.polls[0].correct).toBeNull();
    const host = await (await t.call(engage, "host", { meetingId: MID, op: "state" })).json();
    expect(host.polls[0].counts).toEqual([1, 1]);
    expect(host.polls[0].correctCount).toBe(1);

    await t.call(engage, "host", { meetingId: MID, op: "pollSave", poll: { id: pollId, question: "2+2?", options: ["3", "4"], quiz: true, correct: [1], status: "closed", shared: true } });
    s = await (await t.call(engage, "amina", { meetingId: MID, op: "state" })).json();
    expect(s.polls[0].counts).toEqual([1, 1]);
    expect(s.polls[0].myCorrect).toBe(true);
  });

  it("Q&A: ask, upvote (not your own), host answers privately", async () => {
    const t = setup();
    t.lk.join(MID, "u-amina.d1", "u-amina");
    await t.db.setParticipantStatus(MID, ["u-amina", "u-brian"], "admitted");
    await t.call(engage, "amina", { meetingId: MID, op: "ask", text: "Will slides be shared?", anonymous: true });
    const q = t.db.questions[0];
    expect((await t.call(engage, "amina", { meetingId: MID, op: "vote", questionId: q.id })).status).toBe(400);
    await t.call(engage, "brian", { meetingId: MID, op: "vote", questionId: q.id });
    const s = await (await t.call(engage, "host", { meetingId: MID, op: "state" })).json();
    expect(s.questions[0]).toMatchObject({ votes: 1, name: "Anonymous" });
    const r = await (await t.call(engage, "host", { meetingId: MID, op: "qAnswerPrivate", questionId: q.id, text: "Yes" })).json();
    expect(r.delivered).toBe(true);
    expect(t.lk.data.find((d) => (d.payload as { type: string }).type === "qaPrivate")!.identities).toEqual(["u-amina.d1"]);
  });

  it("people who weren't admitted can't participate", async () => {
    const t = setup();
    expect((await t.call(engage, "brian", { meetingId: MID, op: "state" })).status).toBe(403);
  });
});

describe("book", () => {
  it("creates a meeting owned by the page owner for a valid slot only", async () => {
    const now = Date.UTC(2026, 11, 18, 21, 34);
    const t = setup({}, { now: () => now });
    t.db.pages.set("clous", {
      id: "clous",
      owner_id: "u-host",
      config: { v: 1, title: "Call", hostName: "Clous", durationMin: 30, days: [1], startMin: 540, endMin: 600, tz: "Africa/Kampala", rangeDays: 7, bufferMin: 0, noticeMin: 60, questions: [{ label: "Goal", required: true }] },
    });
    const slot = Date.UTC(2026, 11, 21, 6, 0); // Mon 09:00 EAT
    expect((await t.call(book, "amina", { pageId: "clous", slot: slot + 60_000, name: "A", answers: ["x"] })).status).toBe(409);
    expect((await t.call(book, "amina", { pageId: "clous", slot, name: "A", answers: [] })).status).toBe(400);
    const r = await (await t.call(book, "amina", { pageId: "clous", slot, name: "Amina", answers: ["Growth"] })).json();
    expect(t.db.meetings.get(r.meetingId)!.host_id).toBe("u-host");
    expect((await t.call(book, "brian", { pageId: "clous", slot, name: "B", answers: ["y"] })).status).toBe(409);
  });
});

describe("core", () => {
  it("waiting participants get no permissions at all", () => {
    expect(permissionFor("participant", "waiting", { allow_chat: true, allow_screen: true, allow_unmute: true })).toMatchObject({ canSubscribe: false, canPublishData: false });
  });

  it("plans a paginated gallery: 1,000 people, 25 tiles, subscribe only to visible cameras", () => {
    const people: TileCandidate[] = Array.from({ length: 1000 }, (_, i) => ({
      identity: `p${i}`,
      isLocal: i === 0,
      hasCamera: i % 2 === 0,
      isScreenSharing: false,
      role: i === 1 ? "host" : "participant",
      joinedAt: i,
      handRaisedAt: 0,
    }));
    const p1 = planGallery({ people, page: 0, pageSize: 25, view: "gallery", activeSpeakers: [], pinned: [], spotlight: [] });
    expect(p1.pageCount).toBe(40);
    expect(p1.pageIdentities).toHaveLength(25);
    expect(p1.pageIdentities.slice(0, 2)).toEqual(["p0", "p1"]); // me, then host
    expect(p1.subscribeVideo.size).toBeLessThanOrEqual(25);
    expect(p1.subscribeVideo.has("p0")).toBe(false); // never subscribe to myself

    const last = planGallery({ people, page: 99, pageSize: 25, view: "gallery", activeSpeakers: [], pinned: ["p998"], spotlight: [] });
    expect(last.page).toBe(39);
    expect(last.subscribeVideo.has("p998")).toBe(true); // pinned is always subscribed

    const sp = planGallery({ people, page: 0, pageSize: 9, view: "speakers", activeSpeakers: ["p500", "p42", "p7"], pinned: [], spotlight: [] });
    expect(sp.pageIdentities).toEqual(["p500", "p42", "p7", "p0"]);
    expect([...sp.subscribeVideo].sort()).toEqual(["p42", "p500"]);
  });
});
