import { describe, expect, it } from "vitest";
import { planGallery, type TileCandidate } from "../src/lib/gallery";

const person = (i: number, extra: Partial<TileCandidate> = {}): TileCandidate => ({
  identity: `u${i}`,
  isLocal: i === 0,
  hasCamera: true,
  isScreenSharing: false,
  role: "participant",
  joinedAt: i,
  handRaisedAt: 0,
  ...extra,
});
const crowd = (n: number) => Array.from({ length: n }, (_, i) => person(i));
const base = { page: 0, pageSize: 9, view: "gallery" as const, activeSpeakers: [], pinned: [], spotlight: [] };

describe("planGallery", () => {
  it("pages a large meeting and never subscribes to more than one page", () => {
    const plan = planGallery({ ...base, people: crowd(1000) });
    expect(plan.pageCount).toBe(Math.ceil(1000 / 9));
    expect(plan.pageIdentities).toHaveLength(9);
    expect(plan.pageIdentities[0]).toBe("u0"); // you are first
    expect(plan.subscribeVideo.size).toBe(8); // not your own camera
  });

  it("clamps the page number", () => {
    const plan = planGallery({ ...base, people: crowd(20), page: 99 });
    expect(plan.page).toBe(2);
    expect(plan.pageIdentities).toEqual(["u18", "u19"]);
    expect(planGallery({ ...base, people: crowd(20), page: -3 }).page).toBe(0);
  });

  it("puts hosts before others and people without cameras last", () => {
    const people = [person(0), person(1, { hasCamera: false }), person(2), person(3, { role: "host" }), person(4, { role: "cohost" })];
    expect(planGallery({ ...base, people }).pageIdentities).toEqual(["u0", "u3", "u4", "u2", "u1"]);
  });

  it("keeps pinned and spotlighted people on page 1 and subscribed", () => {
    const plan = planGallery({ ...base, people: crowd(50), pinned: ["u40"], spotlight: ["u41"] });
    expect(plan.pageIdentities.slice(0, 2)).toEqual(["u40", "u41"]);
    const page2 = planGallery({ ...base, people: crowd(50), page: 1, pinned: ["u40"] });
    expect(page2.subscribeVideo.has("u40")).toBe(true);
  });

  it("does not subscribe to cameras that are off", () => {
    const people = [person(0), person(1, { hasCamera: false }), person(2)];
    expect([...planGallery({ ...base, people }).subscribeVideo]).toEqual(["u2"]);
  });

  it("speakers view shows the most recent speakers, then you", () => {
    const plan = planGallery({ ...base, view: "speakers", people: crowd(30), activeSpeakers: ["u7", "u3", "gone"] });
    expect(plan.pageIdentities).toEqual(["u7", "u3", "u0"]);
    expect([...plan.subscribeVideo].sort()).toEqual(["u3", "u7"]);
    expect(plan.pageCount).toBe(1);
  });
});
