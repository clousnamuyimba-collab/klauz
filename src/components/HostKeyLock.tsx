import { useEffect, useState } from "react";
import {
  hostKeyProtected,
  isHostKeyLocked,
  lockHostKeyNow,
  onHostKeyChange,
  protectHostKey,
  unlockHostKey,
  unprotectHostKey,
  useTemporaryIdentity,
} from "../meeting/identity";
import { PIN_RULE, pinOk } from "../lib/keyVault";

export function useHostKeyState() {
  const read = () => ({ locked: isHostKeyLocked(), protectedKey: hostKeyProtected() });
  const [s, set] = useState(read);
  useEffect(() => onHostKeyChange(() => set(read())), []);
  return s;
}

/** Full-page screen shown while the host key is PIN-locked. */
export function UnlockHostScreen() {
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="page narrow stack">
      <h1>🔒 Unlock KlauzMeet</h1>
      <p>Your host key is locked with a PIN on this device. Type it to host your meetings and use your saved settings.</p>
      <form
        className="row gap-s wrap"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMsg((await unlockHostKey(pin)) ?? "");
          setBusy(false);
          setPin("");
        }}
      >
        <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Your PIN" aria-label="Host key PIN" autoFocus autoComplete="off" />
        <button className="btn primary" disabled={!pin || busy}>
          {busy ? "Unlocking…" : "Unlock"}
        </button>
      </form>
      {msg && <p className="bad small">{msg}</p>}
      <button className="btn ghost" onClick={useTemporaryIdentity}>
        Just join as a guest this time
      </button>
      <p className="muted small">As a guest you can join other people's meetings, but you won't have host controls for your own.</p>
    </div>
  );
}

/** Settings card to add or remove the host key PIN. */
export function HostKeyCard() {
  const { protectedKey } = useHostKeyState();
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [msg, setMsg] = useState("");
  return (
    <section className="card stack">
      <h2>Protect your host key</h2>
      <p className="muted small">
        Your host key proves you're the host of your meetings. Lock it with a PIN so nobody else using this browser can host as you. You'll type the PIN
        once each time you open KlauzMeet.
      </p>
      {protectedKey ? (
        <>
          <p className="small">🔒 Your host key is locked with a PIN.</p>
          <div className="row gap-s">
            <button className="btn sm" onClick={lockHostKeyNow}>
              Lock now
            </button>
            <button
              className="btn sm ghost"
              onClick={async () => {
                if (!confirm("Remove the PIN from your host key?")) return;
                try {
                  await unprotectHostKey();
                  setMsg("PIN removed.");
                } catch (e) {
                  setMsg((e as Error).message);
                }
              }}
            >
              Remove PIN
            </button>
          </div>
        </>
      ) : (
        <form
          className="row gap-s wrap"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!pinOk(pin)) return setMsg(PIN_RULE);
            if (pin !== pin2) return setMsg("The two PINs don't match.");
            try {
              await protectHostKey(pin);
              setPin("");
              setPin2("");
              setMsg("Locked. Keep your PIN safe: without it, this browser can't host your existing meetings.");
            } catch (err) {
              setMsg((err as Error).message);
            }
          }}
        >
          <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Choose a PIN" aria-label="Choose a host key PIN" autoComplete="new-password" />
          <input type="password" value={pin2} onChange={(e) => setPin2(e.target.value)} placeholder="Type it again" aria-label="Repeat the host key PIN" autoComplete="new-password" />
          <button className="btn sm primary" disabled={!pin}>
            Lock my host key
          </button>
        </form>
      )}
      {msg && <p className="small">{msg}</p>}
    </section>
  );
}
