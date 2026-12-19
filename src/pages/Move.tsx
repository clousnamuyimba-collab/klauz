import { useEffect, useState } from "react";
import { openText, sealText } from "../lib/keyVault";
import { OFFICIAL_URL } from "../lib/official";

// KlauzMeet moved from clousnamuyimba-collab.github.io/klauz/ to klauzmeet.github.io.
// Each address has its own browser storage, so the owner's data (host key, settings,
// meetings, booking page) is carried across in one encrypted link plus a code shown
// on screen. Everyone else is simply forwarded, keeping their invite or booking link.

export const OLD_HOST = "clousnamuyimba-collab.github.io";
const ROUNDS = 300_000;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const KEEP = (k: string) => k.startsWith("klauz.") && !k.startsWith("klauz.chat.") && !k.startsWith("klauz.debug");

const newCode = () => {
  const out: string[] = [];
  while (out.length < 10) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 248) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
  }
  return `${out.slice(0, 5).join("")}-${out.slice(5).join("")}`;
};
const normal = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");
const toUrl = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromUrl = (s: string) => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  return t + "=".repeat((4 - (t.length % 4)) % 4);
};

function ownerData(): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (KEEP(k)) out[k] = localStorage.getItem(k)!;
  }
  return out;
}

/** Shown on the old address. */
export function MovedPage() {
  const hash = location.hash;
  const hasData = !!localStorage.getItem("klauz.identity");
  const target = OFFICIAL_URL + (hash && hash !== "#/" ? hash : "");
  const [link, setLink] = useState("");
  const [code, setCode] = useState("");

  // Visitors (and anyone following an invite or booking link) go straight to the new address.
  useEffect(() => {
    if (!hasData || /^#\/(j|book)\//.test(hash)) location.replace(target);
  }, [hasData, hash, target]);

  if (!hasData || /^#\/(j|book)\//.test(hash)) return <div className="page narrow muted">Taking you to KlauzMeet's new address…</div>;

  const prepare = async () => {
    const c = newCode();
    const sealed = await sealText(JSON.stringify(ownerData()), normal(c), ROUNDS);
    setLink(`${OFFICIAL_URL}#/move/${toUrl(sealed.salt)}.${toUrl(sealed.iv)}.${toUrl(sealed.ct)}`);
    setCode(c);
  };

  return (
    <div className="page narrow stack">
      <h1>KlauzMeet has a new address</h1>
      <p>
        KlauzMeet now lives at <a href={OFFICIAL_URL}>klauzmeet.github.io</a>. Invite and booking links to this old address forward there automatically.
      </p>
      <section className="card stack">
        <h2>Bring your things with you</h2>
        <p className="small">
          This browser holds your host key, settings, scheduled meetings and booking page for the old address. Move them across so you stay the host of
          your meetings. Locked keys stay locked with the same PINs.
        </p>
        {!link ? (
          <button className="btn primary" onClick={() => void prepare()}>
            Move my things to the new address
          </button>
        ) : (
          <>
            <p className="small">1. Note this one-time code:</p>
            <div className="device-code">{code}</div>
            <p className="small">2. Then open the new address and type it there:</p>
            <a className="btn primary" href={link}>
              Open klauzmeet.github.io
            </a>
          </>
        )}
      </section>
      <section className="card stack">
        <h2>Clean up afterwards</h2>
        <p className="small">Once you've moved in, erase your KlauzMeet data from this old address so nothing is left behind in this browser.</p>
        <button
          className="btn sm ghost"
          onClick={() => {
            if (!confirm("Erase all KlauzMeet data from the old address in this browser? Only do this after moving in.")) return;
            for (const k of Object.keys(localStorage)) if (k.startsWith("klauz.") || k.startsWith("qa.")) localStorage.removeItem(k);
            try {
              sessionStorage.clear();
            } catch {
              /* ignore */
            }
            location.replace(OFFICIAL_URL);
          }}
        >
          Erase my data from the old address
        </button>
      </section>
      <a href={OFFICIAL_URL}>Skip and go to the new address</a>
    </div>
  );
}

/** Route #/move/<salt>.<iv>.<ct> on the new address. */
export function MoveInPage({ encoded }: { encoded: string }) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const parts = encoded.split(".");
  const home = () => history.replaceState(null, "", location.href.split("#")[0] + "#/");

  if (parts.length !== 3) return <div className="page narrow">This moving link is incomplete. Create a new one on the old address.</div>;
  if (done)
    return (
      <div className="page narrow stack">
        <h1>All moved in</h1>
        <p>Your host key, settings, meetings and booking page are now on this address.</p>
      </div>
    );

  return (
    <form
      className="page narrow stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg("");
        try {
          const json = await openText({ salt: fromUrl(parts[0]), iv: fromUrl(parts[1]), ct: fromUrl(parts[2]), rounds: ROUNDS }, normal(code));
          const data = JSON.parse(json) as Record<string, string>;
          for (const [k, v] of Object.entries(data)) if (KEEP(k) && typeof v === "string") localStorage.setItem(k, v);
          setDone(true);
          setTimeout(() => {
            home();
            location.reload();
          }, 1500);
        } catch {
          setMsg("That code doesn't match. Check it and try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>Move in to KlauzMeet's new address</h1>
      <p>Type the one-time code shown on the old address.</p>
      {localStorage.getItem("klauz.identity") && (
        <p className="warn small">This browser already has KlauzMeet data here. Moving in replaces it with the data from the old address.</p>
      )}
      <label>
        One-time code
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXX-XXXXX" className="mono" autoFocus autoComplete="off" />
      </label>
      {msg && <p className="bad small">{msg}</p>}
      <button className="btn primary" disabled={busy || normal(code).length < 10}>
        {busy ? "Moving…" : "Move in"}
      </button>
    </form>
  );
}
