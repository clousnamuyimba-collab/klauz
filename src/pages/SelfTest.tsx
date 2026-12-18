import { useEffect, useState } from "react";
import { getRelaySockets, joinRoom } from "trystero";
import { APP_ID } from "../meeting/engine";
import { customRelays, turnServers } from "../lib/storage";
import { randomCode } from "../lib/ids";

// Connection self-test: checks WebRTC support, which network routes the
// browser can find (ICE candidates), and whether two peers can meet through
// the relays. Open #/selftest to run it.

type Line = { ok: boolean | null; text: string };

export function SelfTest() {
  const [lines, setLines] = useState<Line[]>([]);
  const add = (l: Line) => setLines((x) => [...x, l]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (typeof RTCPeerConnection === "undefined") {
        add({ ok: false, text: "WebRTC is not available in this browser." });
        return;
      }
      add({ ok: true, text: "WebRTC is available." });

      // ICE candidate gathering
      try {
        const pc = new RTCPeerConnection({
          iceServers: [{ urls: "stun:stun.l.google.com:19302" }, ...turnServers()],
        });
        pc.createDataChannel("t");
        const types = new Set<string>();
        pc.onicecandidate = (e) => {
          if (e.candidate?.type) types.add(e.candidate.type);
        };
        await pc.setLocalDescription(await pc.createOffer());
        await new Promise((r) => setTimeout(r, 4000));
        pc.close();
        const t = [...types];
        add({
          ok: t.length > 0,
          text: t.length
            ? `Network routes found: ${t.join(", ")}${t.includes("srflx") ? "" : " (no public route; calls may need a TURN server)"}`
            : "No network routes found. This network blocks WebRTC.",
        });
      } catch (e) {
        add({ ok: false, text: `Couldn't gather network routes: ${e instanceof Error ? e.message : e}` });
      }

      // Relay reachability
      try {
        const relays = customRelays();
        const room = joinRoom({ appId: APP_ID, identity: "none", ...(relays.length ? { relayConfig: { urls: relays } } : {}) }, "selftest-" + randomCode(8));
        await new Promise((r) => setTimeout(r, 6000));
        const socks = Object.values(getRelaySockets());
        const open = socks.filter((w) => w.readyState === WebSocket.OPEN).length;
        add({ ok: open > 0, text: `${open} of ${socks.length} signaling relays reachable.` });
        await room.leave();
      } catch (e) {
        add({ ok: false, text: `Relay check failed: ${e instanceof Error ? e.message : e}` });
      }
      if (!cancelled) add({ ok: null, text: "Done." });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="page narrow">
      <h1>Connection test</h1>
      <p className="muted">Checks whether this browser and network can run KlauzMeet calls. It takes about 10 seconds.</p>
      <div className="card stack">
        {lines.length === 0 && <p className="muted">Running…</p>}
        {lines.map((l, i) => (
          <p key={i} className={l.ok === false ? "bad" : l.ok ? "ok" : "muted"} style={{ margin: 0 }}>
            {l.ok === false ? "✗" : l.ok ? "✓" : "•"} {l.text}
          </p>
        ))}
      </div>
    </div>
  );
}
