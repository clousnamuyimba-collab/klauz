import { useEffect, useState } from "react";
import { backendConfigured, getIceServers, type IceInfo } from "../lib/backend";

// Automatic connection test, using the same STUN/TURN servers a real call uses:
//  1. server round-trip time
//  2. which network routes this browser can find (direct, public, relay over UDP/TCP/TLS)
//  3. a live loopback through the TURN relay: latency and packet loss
// No setup needed.

type Line = { ok: boolean | null; text: string };

async function gather(iceServers: RTCIceServer[], ms = 5000) {
  const pc = new RTCPeerConnection({ iceServers });
  pc.createDataChannel("probe");
  const found: { type: string; protocol: string; relayProtocol?: string }[] = [];
  pc.onicecandidate = (e) => {
    const c = e.candidate as (RTCIceCandidate & { relayProtocol?: string }) | null;
    if (c?.type) found.push({ type: c.type, protocol: c.protocol ?? "", relayProtocol: c.relayProtocol });
  };
  await pc.setLocalDescription(await pc.createOffer());
  await new Promise<void>((r) => {
    const t = setTimeout(r, ms);
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") {
        clearTimeout(t);
        r();
      }
    };
  });
  pc.close();
  return found;
}

/** Two peers in this tab, forced through the relay, exchanging 40 pings. */
async function relayLoopback(iceServers: RTCIceServer[], policy: RTCIceTransportPolicy) {
  const a = new RTCPeerConnection({ iceServers, iceTransportPolicy: policy });
  const b = new RTCPeerConnection({ iceServers, iceTransportPolicy: policy });
  a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate).catch(() => {});
  b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate).catch(() => {});
  const ch = a.createDataChannel("ping", { ordered: false, maxRetransmits: 0 });
  b.ondatachannel = (e) => {
    e.channel.onmessage = (m) => e.channel.send(m.data);
  };
  await a.setLocalDescription(await a.createOffer());
  await b.setRemoteDescription(a.localDescription!);
  await b.setLocalDescription(await b.createAnswer());
  await a.setRemoteDescription(b.localDescription!);
  const opened = await new Promise<boolean>((r) => {
    const t = setTimeout(() => r(false), 10000);
    ch.onopen = () => {
      clearTimeout(t);
      r(true);
    };
  });
  if (!opened) {
    a.close();
    b.close();
    return null;
  }
  const sent = new Map<number, number>();
  const rtts: number[] = [];
  ch.onmessage = (m) => {
    const id = Number(m.data);
    const t = sent.get(id);
    if (t) rtts.push(performance.now() - t);
  };
  for (let i = 0; i < 40; i++) {
    sent.set(i, performance.now());
    ch.send(String(i));
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 1000));
  a.close();
  b.close();
  rtts.sort((x, y) => x - y);
  return { median: rtts[Math.floor(rtts.length / 2)] ?? 0, loss: Math.round(((40 - rtts.length) / 40) * 100), received: rtts.length };
}

export function SelfTest() {
  const [lines, setLines] = useState<Line[]>([]);
  const [done, setDone] = useState(false);
  const [run, setRun] = useState(0);
  const add = (l: Line) => setLines((x) => [...x, l]);

  useEffect(() => {
    let cancelled = false;
    setLines([]);
    setDone(false);
    (async () => {
      if (typeof RTCPeerConnection === "undefined") {
        add({ ok: false, text: "This browser can't make video calls (WebRTC is missing). Try Chrome, Edge, Safari or Firefox." });
        return;
      }
      add({ ok: true, text: "Your browser supports video calls." });
      if (!backendConfigured) {
        add({ ok: false, text: "KlauzMeet's server isn't connected yet, so the full test can't run." });
        return;
      }

      // 1. server
      let ice: IceInfo;
      try {
        const t0 = performance.now();
        ice = await getIceServers();
        add({ ok: true, text: `KlauzMeet's server answered in ${Math.round(performance.now() - t0)} ms.` });
      } catch (e) {
        add({ ok: false, text: `Couldn't reach KlauzMeet's server: ${e instanceof Error ? e.message : e}` });
        return;
      }
      if (cancelled) return;

      // 2. routes
      const found = await gather(ice.iceServers);
      if (cancelled) return;
      const types = new Set(found.map((f) => f.type));
      const relay = found.filter((f) => f.type === "relay");
      const relayProtos = new Set(relay.map((r) => r.relayProtocol ?? r.protocol));
      if (!found.length) add({ ok: false, text: "No network routes found. This network blocks video calls." });
      else {
        add({ ok: types.has("srflx") || types.has("relay"), text: `Network routes found: ${[...types].map((t) => ({ host: "local", srflx: "public (direct)", relay: "relay", prflx: "peer" })[t] ?? t).join(", ")}.` });
      }
      if (ice.provider === "none") {
        add({ ok: null, text: "No TURN provider is configured on the server; calls use LiveKit Cloud's built-in relay servers instead." });
      } else {
        add({
          ok: relay.length > 0,
          text: relay.length
            ? `Relay servers reachable over ${[...relayProtos].map((p) => p.toUpperCase()).join(", ")}${relayProtos.has("tls") || relayProtos.has("tcp") ? " (works even on strict mobile and office networks)" : ""}.`
            : "Relay servers couldn't be reached. Calls may fail on strict networks.",
        });
      }
      if (cancelled) return;

      // 3. loopback
      const policy: RTCIceTransportPolicy = ice.provider !== "none" && relay.length ? "relay" : "all";
      const r = await relayLoopback(ice.iceServers, policy);
      if (cancelled) return;
      if (!r) add({ ok: false, text: policy === "relay" ? "Couldn't send data through the relay." : "Couldn't open a test connection." });
      else {
        const good = r.loss <= 5 && r.median < 400;
        add({
          ok: good,
          text: `${policy === "relay" ? "Through the relay" : "Direct"}: ${Math.round(r.median)} ms round trip, ${r.loss}% packet loss${good ? "." : ". Calls may be choppy; try low-bandwidth mode in Settings."}`,
        });
      }
      setDone(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [run]);

  return (
    <div className="page narrow">
      <h1>Connection test</h1>
      <p className="muted">Checks whether this browser and network can run KlauzMeet calls. Takes about 15 seconds.</p>
      <div className="card stack">
        {lines.length === 0 && <p className="muted">Running…</p>}
        {lines.map((l, i) => (
          <p key={i} className={l.ok === false ? "bad" : l.ok ? "ok" : "muted"} style={{ margin: 0 }}>
            {l.ok === false ? "✗" : l.ok ? "✓" : "•"} {l.text}
          </p>
        ))}
        {!done && lines.length > 0 && <p className="muted small">Testing…</p>}
      </div>
      {done && (
        <button className="btn" onClick={() => setRun(run + 1)}>
          Run again
        </button>
      )}
    </div>
  );
}
