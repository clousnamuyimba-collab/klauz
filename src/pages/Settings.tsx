import { useState } from "react";
import { getProfile, getSettings, saveProfile, saveSettings, pickColor, turnServers } from "../lib/storage";
import { askClaude, AiError } from "../lib/ai";
import { Toggle } from "../meeting/ui/PeoplePanels";
import { DeviceLinkCard } from "./DeviceLink";
import { AiKeyCard } from "../components/AiKeyCard";
import { HostKeyCard } from "../components/HostKeyLock";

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
  const [p, setP] = useState(getProfile());
  const [s, setS] = useState(getSettings());
  const [saved, setSaved] = useState(false);
  const turnOk = !s.turnJson.trim() || turnServers(s.turnJson).length > 0;

  const save = () => {
    saveProfile({ ...p, color: pickColor(p.name || "x") });
    // the API key is managed by the key vault, never by this form
    saveSettings({ ...s, anthropicKey: getSettings().anthropicKey });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="page narrow">
      <h1>Settings</h1>
      <p className="muted">Saved in this browser only. Nothing here is sent to a KlauzMeet server, because there isn't one.</p>

      <section className="card stack">
        <h2>Profile</h2>
        <label>
          Display name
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
        <h2>Recording, chat & presenting</h2>
        <Toggle
          label="Also save one audio file per person when I record (clean up one speaker in an editor)"
          on={s.separateAudio}
          onChange={() => setS({ ...s, separateAudio: !s.separateAudio })}
        />
        <Toggle label="Save the chat as a .txt file when I leave a meeting" on={s.autoSaveChat} onChange={() => setS({ ...s, autoSaveChat: !s.autoSaveChat })} />
        <Toggle
          label="Fade the meeting toolbar while I present (hover to bring it back, or press Alt+H any time)"
          on={s.autoHideControls}
          onChange={() => setS({ ...s, autoHideControls: !s.autoHideControls })}
        />
        <p className="muted small">Recordings save straight to MP4 where your browser supports it (Chrome, Edge, Safari), with no conversion step. Chat is also kept on this device per meeting, so it's still there if you rejoin.</p>
      </section>

      <section className="card stack">
        <h2>KlauzMeet AI (Claude)</h2>
        <p className="muted small">
          KlauzMeet AI uses your own Claude API key, from{" "}
          <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener noreferrer">
            console.anthropic.com
          </a>
          . Usage is billed to your Anthropic account. The key stays in this browser, encrypted if you choose a PIN, and goes only to Anthropic.
        </p>
        <AiKeyCard
          onTest={async () => {
            try {
              await askClaude("Reply with exactly: OK", "Test", 10);
              return "✅ Key works.";
            } catch (e) {
              return `❌ ${e instanceof AiError ? e.message : "Failed."}`;
            }
          }}
        />
        <label>
          Model
          <input value={s.aiModel} onChange={(e) => setS({ ...s, aiModel: e.target.value.trim() })} />
        </label>
      </section>

      <section className="card stack">
        <h2>Privacy & safety</h2>
        <Toggle
          label="Start my new meetings with the waiting room on (you let each person in)"
          on={s.waitingRoomByDefault}
          onChange={() => setS({ ...s, waitingRoomByDefault: !s.waitingRoomByDefault })}
        />
        <Toggle
          label={turnOk && s.turnJson.trim() ? "Hide my IP address (send my calls through the TURN server below)" : "Hide my IP address (add a TURN server below first)"}
          on={s.hideIp && !!s.turnJson.trim()}
          onChange={() => s.turnJson.trim() && setS({ ...s, hideIp: !s.hideIp })}
        />
        <p className="muted small">
          Every new meeting gets a strong passcode in its link. In a call, open People → ⋯ → Check safety code and compare the emojis with that
          person: if they match, nobody is listening in.
        </p>
      </section>

      <section className="card stack">
        <h2>Connection (TURN server)</h2>
        <p className="muted small">
          Most calls connect directly. On strict networks (some offices, schools and mobile carriers) people may not see or hear each
          other. A TURN server relays the call to fix that. You can get free TURN credentials from{" "}
          <a href="https://www.metered.ca/tools/openrelay/" target="_blank" rel="noopener noreferrer">
            Open Relay (Metered)
          </a>{" "}
          and paste their "ICE servers" array here. Everyone in the call benefits when at least one side has it.
        </p>
        <textarea
          rows={5}
          className="mono"
          value={s.turnJson}
          onChange={(e) => setS({ ...s, turnJson: e.target.value })}
          placeholder='[{"urls":"turn:global.relay.metered.ca:80","username":"…","credential":"…"}]'
        />
        {!turnOk && <p className="bad small">That doesn't look like a valid ICE servers array.</p>}
        <label>
          Custom relays (advanced, optional)
          <textarea
            rows={2}
            className="mono"
            value={s.relays}
            onChange={(e) => setS({ ...s, relays: e.target.value })}
            placeholder="wss://relay.example.com"
          />
        </label>
        <p className="muted small">
          Relays only introduce browsers to each other; calls still go directly between people. Leave empty to use the public
          relays. If you set your own, they're added to your invite links so guests use them too.
        </p>
        <a href="#/selftest" className="small">
          Run a connection test →
        </a>
      </section>

      <HostKeyCard />

      <DeviceLinkCard />

      <div className="row gap-s">
        <button className="btn primary big" onClick={save}>
          Save settings
        </button>
        {saved && <span className="ok">Saved</span>}
      </div>
    </div>
  );
}
