import { useState } from "react";
import type { Meeting, PeerProfile } from "../engine";
import { Avatar, Icon, Video, useMeeting } from "./common";
import { getSettings } from "../../lib/storage";

type TileData = { key: string; userId: string; p: PeerProfile; self: boolean; kind: "cam" | "screen"; stream: MediaStream | null | undefined };

export function Stage({ m }: { m: Meeting }) {
  useMeeting(m);
  const people = m.roomPeople();
  const byId = new Map(people.map((x) => [x.userId, x]));
  const mirror = getSettings().mirrorSelf;
  const pinned = m.pinned;
  const setPinned = (u: string | null) => m.pin(u);
  const plan = m.plan;

  const camTile = (userId: string): TileData | null => {
    const x = byId.get(userId);
    if (!x) return null;
    return {
      key: userId + ":cam",
      userId,
      p: x.p,
      self: x.self,
      kind: "cam",
      // only people on my screen send me their video
      stream: x.self ? m.localPreview : m.showsVideo(userId) ? m.mediaOf(userId).cam : undefined,
    };
  };
  const tiles = plan.pageIdentities.map(camTile).filter((t): t is TileData => !!t);
  // Presenters see their audience, not a copy of their own screen.
  const screens: TileData[] = people
    .filter(({ p, self }) => p.screen && !self)
    .map(({ userId, p, self }) => ({ key: userId + ":screen", userId, p, self, kind: "screen", stream: self ? m.screenStream : m.mediaOf(userId).screen }));

  const tileProps = { m, mirror, pinned, setPinned };
  const pager =
    plan.pageCount > 1 && m.view === "gallery" ? (
      <div className="pager">
        <button className="icon-btn" disabled={plan.page === 0} onClick={() => m.setPage(plan.page - 1)} aria-label="Previous page">
          ‹
        </button>
        <span>
          Page {plan.page + 1} of {plan.pageCount}
        </span>
        <button className="icon-btn" disabled={plan.page >= plan.pageCount - 1} onClick={() => m.setPage(plan.page + 1)} aria-label="Next page">
          ›
        </button>
      </div>
    ) : null;

  const myShare = m.screenStream ? (
    <div className="my-share">
      <Video stream={m.screenStream} />
      <div className="row between">
        <span>You're presenting</span>
        <button className="link-btn" onClick={() => void m.stopScreenShare()}>
          Stop
        </button>
      </div>
    </div>
  ) : null;

  if (screens.length) {
    const main = screens[screens.length - 1];
    return (
      <div className="stage focus">
        <div className="main-area n1">
          <Tile t={main} big {...tileProps} />
        </div>
        <div className="filmstrip">
          {tiles.slice(0, 8).map((t) => (
            <Tile key={t.key} t={t} {...tileProps} />
          ))}
        </div>
        {pager}
        {myShare}
      </div>
    );
  }

  const n = tiles.length;
  const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5;
  return (
    <div className="stage gallery" style={{ ["--cols" as string]: cols }}>
      {tiles.map((t) => (
        <Tile key={t.key} t={t} {...tileProps} />
      ))}
      {pager}
      {myShare}
      {m.view === "speakers" && n <= 1 && <div className="stage-hint">People who speak will appear here.</div>}
    </div>
  );
}

function Tile({ t, m, big, mirror, pinned, setPinned }: { t: TileData; m: Meeting; big?: boolean; mirror: boolean; pinned: string | null; setPinned: (u: string | null) => void }) {
  const [full, setFull] = useState(false);
  const speaking = t.kind === "cam" && m.speaking.has(t.userId);
  const showVideo = t.kind === "screen" ? !!t.stream : t.p.cam && !!t.stream;
  const host = m.isHostUser(t.userId);
  const cohost = !host && m.isCohostUser(t.userId);
  return (
    <div
      className={`tile ${big ? "big" : ""} ${speaking ? "speaking" : ""} ${t.kind} ${full ? "fullscreen" : ""}`}
      onDoubleClick={() => setFull(!full)}
    >
      {showVideo ? (
        <Video stream={t.stream} mirror={t.self && t.kind === "cam" && mirror} contain={t.kind === "screen"} />
      ) : (
        <div className="tile-avatar">
          <Avatar name={t.p.name} color={t.p.color} size={big ? 110 : 64} />
        </div>
      )}
      {t.p.hand > 0 && t.kind === "cam" && <div className="hand-badge" title="Hand raised">✋</div>}
      <div className="tile-label">
        {t.kind === "cam" && !t.p.mic && (
          <span className="muted-ic" title="Muted">
            <Icon name="micOff" size={14} />
          </span>
        )}
        <span>
          {t.kind === "screen" ? `${t.p.name}'s screen` : t.p.name}
          {t.self && t.kind === "cam" ? " (You)" : ""}
          {host ? " · Host" : cohost ? " · Co-host" : ""}
        </span>
        {t.kind === "cam" && m.nameTwin(t.userId) && (
          <span className="impostor" title="Someone who joined earlier already uses this name">
            ⚠️ Same name
          </span>
        )}
        {t.kind === "cam" && m.impostor(t.userId) && (
          <span className="impostor" title="This name looks like a host or staff member, but this person has no host role">
            ⚠️ Not a host
          </span>
        )}
      </div>
      {t.kind === "cam" && (
        <button
          className="pin-btn"
          title={pinned === t.userId ? "Unpin" : "Pin for me"}
          onClick={() => setPinned(pinned === t.userId ? null : t.userId)}
        >
          <Icon name="pin" size={14} />
        </button>
      )}
    </div>
  );
}
