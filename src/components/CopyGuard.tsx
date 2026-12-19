import { KLAUZ_FINGERPRINT, OFFICIAL_URL } from "../lib/official";

/** Shown when another website tries to load KlauzMeet inside its own page. */
export function FramedNotice() {
  return (
    <div className="copy-guard" role="alert">
      <div className="copy-guard-card">
        <h1>KlauzMeet opens on its own</h1>
        <p>For your safety, KlauzMeet can't be used inside another website.</p>
        <a className="btn primary big" href={OFFICIAL_URL} target="_blank" rel="noopener noreferrer">
          Open KlauzMeet
        </a>
      </div>
    </div>
  );
}

/** Shown instead of the app when KlauzMeet is running on a site that isn't the official one. */
export function UnauthorizedCopy() {
  return (
    <div className="copy-guard" data-owner={KLAUZ_FINGERPRINT} role="alert">
      <div className="copy-guard-card">
        <h1>⚠️ Unauthorised copy</h1>
        <p>
          This website is running a copy of <strong>KlauzMeet</strong> without permission. KlauzMeet is © 2026 clousnamuyimba-collab, all rights
          reserved.
        </p>
        <p>For your safety, don't enter your details or join meetings here. Use the official KlauzMeet instead:</p>
        <a className="btn primary big" href={OFFICIAL_URL}>
          Go to the official KlauzMeet
        </a>
        <p className="muted small">Found this copy somewhere? Please report it at github.com/klauzmeet/klauzmeet.github.io/issues</p>
      </div>
    </div>
  );
}
