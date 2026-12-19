import { describe, expect, it } from "vitest";
import { buildIcs, fold, icsDate, icsEscape } from "../src/lib/ics";
import {
  decodeBooking,
  encodeBooking,
  generateSlots,
  tzOffsetMs,
  zonedToUtc,
  type BookingConfig,
} from "../src/lib/booking";
import { parseJoinInput, prettyId, splitRoomId } from "../src/lib/ids";

describe("ics", () => {
  it("formats UTC dates", () => {
    expect(icsDate(new Date(Date.UTC(2026, 11, 19, 9, 5, 0)))).toBe("20261219T090500Z");
  });
  it("escapes text", () => {
    expect(icsEscape("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
  });
  it("folds long lines", () => {
    const out = fold("X".repeat(200));
    expect(out.split("\r\n").every((l) => l.length <= 75)).toBe(true);
    expect(out.replace(/\r\n /g, "")).toBe("X".repeat(200));
  });
  it("builds a valid invite with reminders", () => {
    const ics = buildIcs({
      uid: "abc",
      title: "Strategy, call",
      start: new Date(Date.UTC(2026, 11, 20, 7, 0)),
      durationMin: 30,
      description: "Hi",
      url: "https://x.github.io/klauz/#/j/abc",
      remindersMin: [1440, 60],
    });
    expect(ics).toContain("DTSTART:20261220T070000Z");
    expect(ics).toContain("DTEND:20261220T073000Z");
    expect(ics).toContain("SUMMARY:Strategy\\, call");
    expect(ics.match(/BEGIN:VALARM/g)?.length).toBe(2);
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  });
});

describe("time zones", () => {
  it("knows Kampala is UTC+3", () => {
    expect(tzOffsetMs(Date.UTC(2026, 5, 1), "Africa/Kampala")).toBe(3 * 3600_000);
  });
  it("converts wall time to UTC across DST", () => {
    // 09:00 in New York: EST (UTC-5) in January, EDT (UTC-4) in July
    expect(new Date(zonedToUtc(2026, 1, 15, 9 * 60, "America/New_York")).toISOString()).toBe(
      "2026-01-15T14:00:00.000Z",
    );
    expect(new Date(zonedToUtc(2026, 7, 15, 9 * 60, "America/New_York")).toISOString()).toBe(
      "2026-07-15T13:00:00.000Z",
    );
  });
});

const cfg: BookingConfig = {
  v: 1,
  title: "1-on-1 Strategy Call",
  hostName: "Clous",
  hostUserId: "U1",
  durationMin: 30,
  days: [1, 2, 3, 4, 5],
  startMin: 9 * 60,
  endMin: 12 * 60,
  tz: "Africa/Kampala",
  rangeDays: 7,
  bufferMin: 15,
  noticeMin: 120,
  questions: [{ label: "Main goal", required: true }],
};

describe("booking", () => {
  it("round-trips through the link (unicode too)", () => {
    const c = { ...cfg, hostName: "Clóus 🎥" };
    expect(decodeBooking(encodeBooking(c))).toEqual(c);
  });
  it("rejects junk", () => {
    expect(decodeBooking("not-a-config")).toBeNull();
  });
  it("generates weekday slots with buffer, notice and range", () => {
    // Saturday 19 Dec 2026, 00:34 Kampala time
    const now = Date.UTC(2026, 11, 18, 21, 34);
    const slots = generateSlots(cfg, now);
    // Mon–Fri within 7 days: Mon 21 … Fri 25 = 5 days × 4 slots (9:00, 9:45, 10:30, 11:15)
    expect(slots.length).toBe(20);
    expect(new Date(slots[0]).toISOString()).toBe("2026-12-21T06:00:00.000Z"); // 09:00 EAT
    expect(new Date(slots[1]).toISOString()).toBe("2026-12-21T06:45:00.000Z");
    expect(slots.every((t) => t >= now + 120 * 60_000)).toBe(true);
  });
  it("respects minimum notice on the same day", () => {
    // Monday 21 Dec 2026, 08:00 Kampala + 2h notice → first slot is 10:30 EAT
    const first = generateSlots(cfg, Date.UTC(2026, 11, 21, 5, 0))[0];
    expect(new Date(first).toISOString()).toBe("2026-12-21T07:30:00.000Z");
    // 09:30 + 2h = 11:30, after the last Monday slot (11:15) → Tuesday 09:00
    const next = generateSlots(cfg, Date.UTC(2026, 11, 21, 6, 30))[0];
    expect(new Date(next).toISOString()).toBe("2026-12-22T06:00:00.000Z");
  });
});

describe("ids", () => {
  it("splits and prettifies", () => {
    expect(splitRoomId("abcdefghjk~UID")).toEqual({ base: "abcdefghjk", host: "UID" });
    expect(prettyId("abcdefghjk~UID")).toBe("abc-def-ghjk");
  });
  it("parses links and raw ids", () => {
    expect(parseJoinInput("https://u.github.io/klauz/#/j/abc234defg~Xy_9?pwd=12%203")).toEqual({
      roomId: "abc234defg~Xy_9",
      passcode: "12 3",
    });
    expect(parseJoinInput("abc234defg~Xy_9")).toEqual({ roomId: "abc234defg~Xy_9", passcode: "" });
    expect(parseJoinInput("hello")).toBeNull();
  });
});

import { renderMarkdown, isSafeUrl } from "../src/lib/safeMarkdown";
describe("safe markdown", () => {
  it("never renders script links or raw HTML", () => {
    const html = renderMarkdown("[a](javascript:alert(1)) ![b](data:text/html,x) [c](JAVASCRIPT:x) <img src=x onerror=alert(1)>");
    expect(html).not.toMatch(/javascript:|data:text|<img[^>]*onerror/i);
    expect(html).toContain("#unsafe-link-removed");
  });
  it("keeps normal links", () => {
    expect(renderMarkdown("[site](https://example.com) [mail](mailto:a@b.c) [guide](02-hosting.md)")).toContain('href="https://example.com"');
    expect(isSafeUrl("02-hosting.md#x")).toBe(true);
    expect(isSafeUrl(" javascript:x")).toBe(false);
  });
});

import { RateLimiter, cleanName, looksLikeStaff, safetyCode, sdpFingerprint } from "../src/lib/guard";
describe("meeting guard", () => {
  it("limits floods", () => {
    const r = new RateLimiter();
    const ok = Array.from({ length: 10 }, (_, i) => r.allow("a", 8, 10_000, 1000 + i));
    expect(ok.filter(Boolean)).toHaveLength(8);
    expect(r.allow("a", 8, 10_000, 20_000)).toBe(true); // window passed
    expect(r.allow("b", 8, 10_000, 1000)).toBe(true); // separate person
  });
  it("cleans names", () => {
    expect(cleanName("  Amina\u202E\u200B  Nakato ")).toBe("Amina Nakato");
    expect(cleanName("x".repeat(80))).toHaveLength(40);
    expect(cleanName("")).toBe("Guest");
  });
  it("spots fake staff names", () => {
    expect(looksLikeStaff("Host Clous")).toBe(true);
    expect(looksLikeStaff("KlauzMeet Support")).toBe(true);
    expect(looksLikeStaff("Hostel Manager")).toBe(false);
    expect(looksLikeStaff("Amina")).toBe(false);
  });
  it("gives both sides the same safety code", async () => {
    const a = "AB:CD:EF", b = "12:34:56";
    expect(await safetyCode(a, b)).toBe(await safetyCode(b, a));
    expect(await safetyCode(a, b)).not.toBe(await safetyCode(a, "12:34:57"));
    expect(sdpFingerprint("v=0\r\na=fingerprint:sha-256 AA:BB:CC\r\n")).toBe("AA:BB:CC");
  });
});

import { createUserIdentity } from "trystero";
import { compactPubOf, signText, userIdFromPub, verifyText } from "../src/lib/signing";
describe("host signatures", () => {
  it("derives the same ID as Trystero and verifies signatures", async () => {
    const id = await createUserIdentity();
    expect(await userIdFromPub(compactPubOf(id))).toBe(id.userId);
    const sig = await signText(id, "booking page");
    expect(await verifyText(id.userId, compactPubOf(id), "booking page", sig)).toBe(true);
    expect(await verifyText(id.userId, compactPubOf(id), "booking page!", sig)).toBe(false);
    const other = await createUserIdentity();
    expect(await verifyText(id.userId, compactPubOf(other), "booking page", await signText(other, "booking page"))).toBe(false);
  });
});
