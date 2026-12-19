import { useState } from "react";
import { exportUserIdentity, importUserIdentity } from "trystero";
import { getHostIdentity } from "../meeting/identity";
import { getStoredIdentity, storeIdentity } from "../lib/storage";
import { openText, sealText } from "../lib/keyVault";

// A device link carries the host key encrypted with a one-time code that is only
// shown on screen. The link alone is useless: you also need the code.

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no look-alikes
const LINK_ROUNDS = 300_000;

function newCode(): string {
  const out: string[] = [];
  while (out.length < 10) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 248) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]); // 248 = 8 × 31, keeps it unbiased
  }
  return `${out.slice(0, 5).join("")}-${out.slice(5).join("")}`;
}
const normalCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");
const toUrl = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromUrl = (s: string) => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  return t + "=".repeat((4 - (t.length % 4)) % 4);
};

/** Settings card: make a private, code-protected link that moves this browser's host key to another device. */
export function DeviceLinkCard() {
  const [link, setLink] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    setBusy(true);
    const id = await getHostIdentity();
    const key = exportUserIdentity(id); // the real key, even if it's PIN-locked on this device
    const c = newCode();
    const sealed = await sealText(key, normalCode(c), LINK_ROUNDS);
    const base = location.href.split("#")[0];
    setLink(`${base}#/device/v2.${toUrl(sealed.salt)}.${toUrl(sealed.iv)}.${toUrl(sealed.ct)}`);
    setCode(c);
    setCopied(false);
    setBusy(false);
  };

  return (
    <section className="card stack">
      <h2>Use your host role on another device</h2>
      <p className="muted small">
        Your host key lives in this browser. A device link copies it to your phone or another computer, so you can host your meetings there too.
        The link is locked with a one-time code that only appears here.
      </p>
      {!link ? (
        <button className="btn" onClick={() => void create()} disabled={busy}>
          {busy ? "Creating…" : "Create device link"}
        </button>
      ) : (
        <>
          <p className="small">1. Open this link on your other device:</p>
          <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Device link" />
          <div className="row gap-s">
            <button
              className="btn sm"
              onClick={() => {
                void navigator.clipboard?.writeText(link);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
          <p className="small">2. Type this code there. It isn't part of the link, so never send the two together:</p>
          <div className="device-code" aria-label="One-time code">
            {code}
          </div>
          <p className="warn small">⚠️ Only use this on your own devices. Anyone who has both the link and the code can host your meetings.</p>
          <button
            className="btn sm ghost"
            onClick={() => {
              setLink("");
              setCode("");
            }}
          >
            Done, hide it
          </button>
        </>
      )}
    </section>
  );
}

/** Route #/device/v2.<salt>.<iv>.<ciphertext>: asks for the code, then stores the host key on this device. */
export function DeviceClaimPage({ encoded }: { encoded: string }) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const parts = encoded.split(".");
  const valid = parts.length === 4 && parts[0] === "v2";
  const existing = getStoredIdentity();
  const forget = () => history.replaceState(null, "", location.href.split("#")[0] + "#/");

  if (!valid)
    return (
      <div className="page narrow stack">
        <h1>This device link doesn't work</h1>
        <p>It may be incomplete or from an older version of KlauzMeet. Create a new one in Settings on your other device.</p>
        <a href="#/" onClick={forget}>
          Go home
        </a>
      </div>
    );
  if (done)
    return (
      <div className="page narrow stack">
        <h1>This device can host your meetings</h1>
        <p>Open your meeting links here and you'll have host controls.</p>
      </div>
    );

  const claim = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    try {
      const key = await openText({ salt: fromUrl(parts[1]), iv: fromUrl(parts[2]), ct: fromUrl(parts[3]), rounds: LINK_ROUNDS }, normalCode(code));
      await importUserIdentity(key); // make sure it's a real host key
      storeIdentity(key);
      setDone(true);
      setTimeout(() => {
        forget();
        location.reload();
      }, 1500);
    } catch {
      setMsg("That code doesn't match this link. Check it and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="page narrow stack" onSubmit={claim}>
      <h1>Use your host role on this device?</h1>
      <p>This link was made in KlauzMeet Settings on another device. Type the code shown there to let this browser host the same meetings.</p>
      <label>
        One-time code
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXX-XXXXX" autoComplete="off" autoFocus className="mono" />
      </label>
      {existing && <p className="warn small">This browser already has its own host key. It will be replaced, so meetings created here before will no longer recognise you as host.</p>}
      {msg && <p className="bad small">{msg}</p>}
      <div className="row gap-s">
        <button className="btn primary" disabled={busy || normalCode(code).length < 10}>
          {busy ? "Checking…" : "Use it here"}
        </button>
        <a className="btn ghost" href="#/" onClick={forget}>
          Cancel
        </a>
      </div>
    </form>
  );
}
