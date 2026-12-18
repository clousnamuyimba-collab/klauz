import { useState } from "react";
import { getProfile, getSettings, saveProfile, saveSettings } from "../lib/storage";
import { Toggle } from "../components/ui";
import { useAuth } from "../lib/useAuth";

const LANGS = [
  ["en-US", "English (US)"],
  ["en-GB", "English (UK)"],
  ["sw-KE", "Swahili"],
  ["fr-FR", "French"],
  ["es-ES", "Spanish"],
  ["pt-BR", "Portuguese"],
  ["ar-SA", "Arabic"],
  ["de-DE", "German"],
  ["hi-IN", "Hindi"],
  ["zh-CN", "Chinese"],
];

export function SettingsPage() {
  const { user, signedIn } = useAuth();
  const [p, setP] = useState(getProfile());
  const [s, setS] = useState(getSettings());
  const [saved, setSaved] = useState(false);
  const save = () => {
    saveProfile(p);
    saveSettings(s);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };
  return (
    <div className="page narrow">
      <h1>Settings</h1>

      <section className="card stack">
        <h2>Account</h2>
        {signedIn ? (
          <p>
            Signed in as <strong>{user?.email}</strong>. <a href="#/account">Manage account</a>
          </p>
        ) : (
          <p>
            You're using KlauzMeet as a guest. <a href="#/account">Sign in or create an account</a> to keep host controls on every device.
          </p>
        )}
        <label>
          Display name in meetings
          <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} maxLength={40} />
        </label>
      </section>

      <section className="card stack">
        <h2>Audio & video</h2>
        <Toggle label="Low-bandwidth mode (smaller video, good for mobile data)" on={s.lowBandwidth} onChange={() => setS({ ...s, lowBandwidth: !s.lowBandwidth })} />
        <Toggle label="Mirror my video" on={s.mirrorSelf} onChange={() => setS({ ...s, mirrorSelf: !s.mirrorSelf })} />
        <label>
          Live caption language
          <select value={s.captionLang} onChange={(e) => setS({ ...s, captionLang: e.target.value })}>
            {LANGS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="card stack">
        <h2>Connection</h2>
        <p className="muted small">
          KlauzMeet sets up its connection servers automatically, including relays for strict mobile and office networks. Nothing to configure.
        </p>
        <a className="btn" href="#/selftest">
          Run a connection test
        </a>
      </section>

      <section className="card stack">
        <h2>Klauz AI</h2>
        <p className="muted small">Klauz AI works out of the box in every meeting. There's a fair-use daily allowance, which is larger when you're signed in.</p>
      </section>

      <div className="row gap-s">
        <button className="btn primary big" onClick={save}>
          Save settings
        </button>
        {saved && <span className="ok">Saved</span>}
      </div>
    </div>
  );
}
