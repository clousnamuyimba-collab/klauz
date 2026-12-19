import { useState } from "react";
import { exportUserIdentity, importUserIdentity } from "trystero";
import { getHostIdentity } from "../meeting/identity";
import { getStoredIdentity, storeIdentity } from "../lib/storage";

/** Settings card: make a private link that moves this browser's host key to another device. */
export function DeviceLinkCard() {
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);

  const create = async () => {
    const id = await getHostIdentity();
    const key = getStoredIdentity() ?? exportUserIdentity(id);
    const base = location.href.split("#")[0];
    setLink(`${base}#/device/${encodeURIComponent(key)}`);
  };

  return (
    <section className="card stack">
      <h2>Use your host role on another device</h2>
      <p className="muted small">
        Your host key lives in this browser. A device link copies it to your phone or another computer, so you can host your meetings there too.
      </p>
      {!link ? (
        <button className="btn" onClick={() => void create()}>
          Create device link
        </button>
      ) : (
        <>
          <p className="warn small">
            ⚠️ Treat this link like a password. Anyone who opens it can host your meetings. Open it only on your own device, and don't send it to anyone.
          </p>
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
            <button className="btn sm ghost" onClick={() => setLink("")}>
              Hide
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** Route #/device/<key>: asks before storing the host key on this device. */
export function DeviceClaimPage({ encoded }: { encoded: string }) {
  const [done, setDone] = useState(false);
  const [bad, setBad] = useState(false);
  const key = (() => {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return "";
    }
  })();
  const existing = getStoredIdentity();
  const same = existing === key;

  const forget = () => history.replaceState(null, "", location.href.split("#")[0] + "#/");

  if (!key || bad)
    return (
      <div className="page narrow">
        <h1>Device link not valid</h1>
        <a href="#/">Go home</a>
      </div>
    );
  if (done || same)
    return (
      <div className="page narrow stack">
        <h1>This device can host your meetings</h1>
        <p>Open your meeting links here and you'll have host controls.</p>
        <a className="btn primary" href="#/" onClick={forget}>
          Go home
        </a>
      </div>
    );
  return (
    <div className="page narrow stack">
      <h1>Use your host role on this device?</h1>
      <p>This link was made in KlauzMeet Settings on another device. It lets this browser host the same meetings.</p>
      {existing && <p className="warn small">This browser already has its own host key. It will be replaced, so meetings created here before will no longer recognise you as host.</p>}
      <p className="muted small">Only continue if you made this link yourself.</p>
      <div className="row gap-s">
        <button
          className="btn primary"
          onClick={async () => {
            try {
              await importUserIdentity(key);
            } catch {
              setBad(true);
              return;
            }
            storeIdentity(key);
            setDone(true);
            // reload so the new key is used everywhere
            setTimeout(() => {
              forget();
              location.reload();
            }, 1200);
          }}
        >
          Yes, use it here
        </button>
        <a className="btn ghost" href="#/" onClick={forget}>
          Cancel
        </a>
      </div>
    </div>
  );
}
