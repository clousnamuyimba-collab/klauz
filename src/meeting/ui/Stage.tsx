import { useEffect, useRef, useState } from "react";
import { Track, type VideoTrack } from "livekit-client";
import type { Meeting, Person } from "../engine";
import { Avatar, Icon, useMeeting } from "./common";
import { getSettings } from "../../lib/storage";

/** Attaches a LiveKit video track to a <video>. Adaptive stream then picks the layer that fits this element. */
function TrackVideo({ track, mirror, contain }: { track: VideoTrack | undefined; mirror?: boolean; contain?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  return <video ref={ref} autoPlay playsInline muted className={`video ${mirror ? "mirror" : ""} ${contain ? "contain" : ""}`} />;
}

function videoTrackOf(m: Meeting, identity: string, source: Track.Source): VideoTrack | undefined {
  const p = m.participant(identity);
  const pub = p?.getTrackPublication(source);
  if (!pub || pub.isMuted) return undefined;
  return pub.track as VideoTrack | undefined;
}

export function Stage({ m }: { m: Meeting }) {
  useMeeting(m);
  const people = m.peopleInRoom();
  const byId = new Map(people.map((p) => [p.identity, p]));
  const plan = m.plan;
  const tiles = plan.pageIdentities.map((id) => byId.get(id)).filter((p): p is Person => !!p);
  const sharer = m.screenSharer();
  const sharerPerson = sharer ? byId.get(sharer) : undefined;
  const mirror = getSettings().mirrorSelf;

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

  if (sharerPerson) {
    const strip = tiles.slice(0, 8);
    return (
      <div className="stage focus">
        <div className="main-area n1">
          <div className="tile big screen">
            <TrackVideo track={videoTrackOf(m, sharerPerson.identity, Track.Source.ScreenShare)} contain />
            <div className="tile-label">
              <span>{sharerPerson.isLocal ? "You're sharing your screen" : `${sharerPerson.name}'s screen`}</span>
            </div>
          </div>
        </div>
        <div className="filmstrip">
          {strip.map((p) => (
            <Tile key={p.identity} m={m} p={p} mirror={mirror} />
          ))}
        </div>
        {pager}
      </div>
    );
  }

  const n = tiles.length;
  const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5;
  return (
    <div className="stage gallery" style={{ ["--cols" as string]: cols }}>
      {tiles.map((p) => (
        <Tile key={p.identity} m={m} p={p} mirror={mirror} />
      ))}
      {pager}
      {m.view === "speakers" && tiles.length <= 1 && <div className="stage-hint">Active speakers appear here when people talk.</div>}
    </div>
  );
}

function Tile({ m, p, mirror }: { m: Meeting; p: Person; mirror: boolean }) {
  const [full, setFull] = useState(false);
  const track = p.cam ? videoTrackOf(m, p.identity, Track.Source.Camera) : undefined;
  const pinned = m.pinned === p.identity;
  const spot = m.state?.spotlight.includes(p.identity);
  return (
    <div className={`tile ${p.speaking ? "speaking" : ""} ${full ? "fullscreen" : ""}`} onDoubleClick={() => setFull(!full)}>
      {track ? (
        <TrackVideo track={track} mirror={p.isLocal && mirror} />
      ) : (
        <div className="tile-avatar">
          <Avatar name={p.name} color={p.color} size={64} />
        </div>
      )}
      {p.hand > 0 && <div className="hand-badge">✋</div>}
      <div className="tile-label">
        {!p.mic && (
          <span className="muted-ic" title="Muted">
            <Icon name="micOff" size={14} />
          </span>
        )}
        <span>
          {p.name}
          {p.isLocal ? " (You)" : ""}
          {p.role === "host" ? " · Host" : p.role === "cohost" ? " · Co-host" : ""}
          {spot ? " · ★" : ""}
        </span>
      </div>
      <button className={`pin-btn ${pinned ? "on" : ""}`} title={pinned ? "Unpin" : "Pin for me"} onClick={() => m.pin(pinned ? null : p.identity)}>
        <Icon name="pin" size={14} />
      </button>
    </div>
  );
}
