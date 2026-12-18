import { useState } from "react";
import type { Meeting, PeerProfile } from "../engine";
import { Avatar, Icon, Video, useMeeting } from "./common";
import { getSettings } from "../../lib/storage";

export type Layout = "gallery" | "speaker";

type TileData = { key: string; userId: string; p: PeerProfile; self: boolean; kind: "cam" | "screen"; stream: MediaStream | null | undefined };

export function Stage({ m, layout, pinned, setPinned }: { m: Meeting; layout: Layout; pinned: string | null; setPinned: (u: string | null) => void }) {
  useMeeting(m);
  const people = m.roomPeople();
  const mirror = getSettings().mirrorSelf;

  const cams: TileData[] = people.map(({ userId, p, self }) => ({
    key: userId + ":cam",
    userId,
    p,
    self,
    kind: "cam",
    stream: self ? m.localPreview : m.mediaOf(userId).cam,
  }));
  const screens: TileData[] = people
    .filter(({ p }) => p.screen)
    .map(({ userId, p, self }) => ({
      key: userId + ":screen",
      userId,
      p,
      self,
      kind: "screen",
      stream: self ? m.screenStream : m.mediaOf(userId).screen,
    }));

  const spot = m.settings.spotlight.filter((u) => people.some((x) => x.userId === u));
  let main: TileData[] = [];
  if (screens.length) main = [screens[screens.length - 1]];
  else if (pinned && cams.some((c) => c.userId === pinned)) main = cams.filter((c) => c.userId === pinned);
  else if (spot.length) main = cams.filter((c) => spot.includes(c.userId));
  else if (layout === "speaker" && cams.length > 1) {
    const sp = m.activeSpeaker && m.activeSpeaker !== m.selfUserId ? m.activeSpeaker : cams.find((c) => !c.self)?.userId;
    main = cams.filter((c) => c.userId === sp);
  }

  const tileProps = { m, mirror, pinned, setPinned };

  if (!main.length) {
    const n = cams.length;
    const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5;
    return (
      <div className="stage gallery" style={{ ["--cols" as string]: cols }}>
        {cams.map((t) => (
          <Tile key={t.key} t={t} {...tileProps} />
        ))}
      </div>
    );
  }

  const rest = [...screens.filter((s) => !main.includes(s)), ...cams.filter((c) => !main.includes(c))];
  return (
    <div className="stage focus">
      <div className={`main-area n${main.length}`}>
        {main.map((t) => (
          <Tile key={t.key} t={t} big {...tileProps} />
        ))}
      </div>
      {rest.length > 0 && (
        <div className="filmstrip">
          {rest.map((t) => (
            <Tile key={t.key} t={t} {...tileProps} />
          ))}
        </div>
      )}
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
