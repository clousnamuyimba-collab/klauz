// Which video tiles to show and which cameras to receive. Pure function, unit-tested.
// ---------- gallery planning (used by the web app) ----------

export type TileCandidate = {
  identity: string;
  isLocal: boolean;
  hasCamera: boolean;
  isScreenSharing: boolean;
  role: "host" | "cohost" | "participant";
  joinedAt: number;
  handRaisedAt: number;
};

export type GalleryPlan = {
  page: number;
  pageCount: number;
  pageIdentities: string[]; // tiles to render on this page (in order)
  subscribeVideo: Set<string>; // remote identities whose camera we subscribe to
};

/**
 * Decide which video tiles to render and which remote cameras to subscribe to.
 * Never more than `pageSize` tiles, plus pinned / spotlighted / active speakers.
 */
export function planGallery(opts: {
  people: TileCandidate[];
  page: number;
  pageSize: number;
  view: "gallery" | "speakers";
  activeSpeakers: string[]; // most recent first
  pinned: string[];
  spotlight: string[];
}): GalleryPlan {
  const { people, pageSize, view } = opts;
  const byId = new Map(people.map((p) => [p.identity, p]));
  const featured = [...opts.pinned, ...opts.spotlight].filter((id, i, a) => byId.has(id) && a.indexOf(id) === i);

  let ordered: TileCandidate[];
  if (view === "speakers") {
    const recent = opts.activeSpeakers.filter((id) => byId.has(id));
    const ids = [...featured, ...recent].filter((id, i, a) => a.indexOf(id) === i);
    const local = people.find((p) => p.isLocal);
    if (local && !ids.includes(local.identity)) ids.push(local.identity);
    ordered = ids.map((id) => byId.get(id)!).slice(0, pageSize);
    return {
      page: 0,
      pageCount: 1,
      pageIdentities: ordered.map((p) => p.identity),
      subscribeVideo: new Set(ordered.filter((p) => !p.isLocal && p.hasCamera).map((p) => p.identity)),
    };
  }

  const rank = (p: TileCandidate) => (p.isLocal ? 0 : p.role === "host" ? 1 : p.role === "cohost" ? 2 : p.hasCamera ? 3 : 4);
  ordered = [...people].sort((a, b) => rank(a) - rank(b) || a.joinedAt - b.joinedAt || a.identity.localeCompare(b.identity));
  // featured people go first so they're always on page 1
  ordered = [...featured.map((id) => byId.get(id)!), ...ordered.filter((p) => !featured.includes(p.identity))];

  const pageCount = Math.max(1, Math.ceil(ordered.length / pageSize));
  const page = Math.min(Math.max(0, opts.page), pageCount - 1);
  const slice = ordered.slice(page * pageSize, page * pageSize + pageSize);
  const subscribe = new Set(slice.filter((p) => !p.isLocal && p.hasCamera).map((p) => p.identity));
  for (const id of featured) if (byId.get(id)?.hasCamera && !byId.get(id)?.isLocal) subscribe.add(id);
  return { page, pageCount, pageIdentities: slice.map((p) => p.identity), subscribeVideo: subscribe };
}

