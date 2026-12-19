import { useEffect, useState } from "react";
import { forgetKey, keyState, lockNow, onKeyChange, PIN_RULE, pinOk, saveForTab, saveWithPin, unlock, currentKey } from "../lib/keyVault";

function useKeyState() {
  const [s, set] = useState(keyState());
  useEffect(() => onKeyChange(() => set(keyState())), []);
  return s;
}

/** Small "type your PIN" form, used wherever the key is locked. */
export function UnlockKey({ compact }: { compact?: boolean }) {
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={compact ? "row gap-s" : "stack"}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const err = await unlock(pin);
        setBusy(false);
        setPin("");
        setMsg(err ?? "");
      }}
    >
      <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Your PIN" aria-label="PIN to unlock your Claude key" autoComplete="off" />
      <button className="btn sm primary" disabled={!pin || busy}>
        {busy ? "Unlocking…" : "Unlock"}
      </button>
      {msg && <span className="bad small">{msg}</span>}
    </form>
  );
}

/** Settings card for adding, protecting, unlocking and removing the Claude key. */
export function AiKeyCard({ onTest }: { onTest: () => Promise<string> }) {
  const state = useKeyState();
  const [key, setKey] = useState("");
  const [mode, setMode] = useState<"pin" | "tab">("pin");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [msg, setMsg] = useState("");
  const [test, setTest] = useState("");

  const save = async (apiKey: string) => {
    setMsg("");
    if (!apiKey.trim().startsWith("sk-")) return setMsg("That doesn't look like a Claude API key (it starts with sk-ant-).");
    if (mode === "pin") {
      if (!pinOk(pin)) return setMsg(PIN_RULE);
      if (pin !== pin2) return setMsg("The two PINs don't match.");
      await saveWithPin(apiKey, pin);
    } else saveForTab(apiKey);
    setKey("");
    setPin("");
    setPin2("");
    setMsg("Saved.");
  };

  const chooser = (
    <>
      <div className="stack small">
        <label className="choice">
          <input type="radio" checked={mode === "pin"} onChange={() => setMode("pin")} /> Lock it with a PIN on this device (recommended)
        </label>
        <label className="choice">
          <input type="radio" checked={mode === "tab"} onChange={() => setMode("tab")} /> Don't remember it: forget the key when I close this tab
        </label>
      </div>
      {mode === "pin" && (
        <div className="row gap-s wrap">
          <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Choose a PIN" aria-label="Choose a PIN" autoComplete="new-password" />
          <input type="password" value={pin2} onChange={(e) => setPin2(e.target.value)} placeholder="Type it again" aria-label="Repeat the PIN" autoComplete="new-password" />
          <span className="muted small">{PIN_RULE}</span>
        </div>
      )}
    </>
  );

  return (
    <div className="stack">
      {state === "none" && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save(key);
          }}
        >
          <label>
            API key
            <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" />
          </label>
          {chooser}
          <button className="btn primary sm" disabled={!key.trim()}>
            Save key
          </button>
        </form>
      )}

      {state === "plain" && (
        <section className="card warn stack">
          <strong>Your key isn't protected yet</strong>
          <p className="small">It was saved by an older version of KlauzMeet without encryption. Choose how to protect it:</p>
          {chooser}
          <button className="btn primary sm" onClick={() => void save(currentKey() ?? "")}>
            Protect my key
          </button>
        </section>
      )}

      {state === "locked" && (
        <>
          <p className="small">🔒 Your key is saved and locked. Type your PIN to use KlauzMeet AI.</p>
          <UnlockKey />
        </>
      )}
      {state === "unlocked" && <p className="small">🔓 Your key is unlocked until you close this tab or lock it.</p>}
      {state === "tab" && <p className="small">🕒 Your key is kept only until you close this tab.</p>}

      {state !== "none" && (
        <div className="row gap-s wrap">
          {state === "unlocked" && (
            <button className="btn sm" onClick={lockNow}>
              Lock now
            </button>
          )}
          {(state === "unlocked" || state === "tab" || state === "plain") && (
            <button
              className="btn sm"
              onClick={async () => {
                setTest("Testing…");
                setTest(await onTest());
              }}
            >
              Test key
            </button>
          )}
          <button
            className="btn sm ghost"
            onClick={() => {
              if (confirm("Remove your Claude key from this browser?")) forgetKey();
            }}
          >
            Remove key
          </button>
          <span className="small">{test}</span>
        </div>
      )}
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}
