// Minimal Nostr relay for Klauz signaling (local testing or self-hosting).
// Run: npm run relay  (listens on ws://localhost:7777; put it behind wss:// for real use)
// Then add the relay URL under Settings → Custom relays.
import { WebSocketServer } from "ws";
const wss = new WebSocketServer({ port: Number(process.env.PORT) || 7777 });
const subs = new Map(); // ws -> Map(subId -> filter)
let events = 0;
const matches = (f, ev) =>
  (!f.kinds || f.kinds.includes(ev.kind)) &&
  (!f["#x"] || ev.tags.some((t) => t[0] === "x" && f["#x"].includes(t[1])));
wss.on("connection", (ws) => {
  subs.set(ws, new Map());
  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m[0] === "REQ") { subs.get(ws).set(m[1], m[2] ?? {}); ws.send(JSON.stringify(["EOSE", m[1]])); }
    else if (m[0] === "CLOSE") subs.get(ws).delete(m[1]);
    else if (m[0] === "EVENT") {
      const ev = m[1]; events++;
      ws.send(JSON.stringify(["OK", ev.id, true, ""]));
      for (const [c, s] of subs) for (const [id, f] of s) if (matches(f, ev) && c.readyState === 1) c.send(JSON.stringify(["EVENT", id, ev]));
    }
  });
  ws.on("close", () => subs.delete(ws));
});
setInterval(() => console.log(`clients=${subs.size} events=${events}`), 10000);
console.log("relay on ws://localhost:7777");
