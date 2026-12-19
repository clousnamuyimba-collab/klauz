import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";

// Security rules for the published site: only KlauzMeet's own scripts may run, and
// the page may only talk to signalling relays and the Claude API. Added to the
// built page only, because the dev server needs inline scripts.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: mediastream:",
  // ws://localhost is only allowed in local test builds (KLAUZ_QA=1), never on the live site
  `connect-src 'self' wss: https://api.anthropic.com${process.env.KLAUZ_QA ? " ws://localhost:*" : ""}`,
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-src 'none'",
  "manifest-src 'self'",
  ...(process.env.KLAUZ_QA ? [] : ["upgrade-insecure-requests"]),
].join("; ");
// Copyright notice stamped at the top of every published script.
const NOTICE =
  "/*! KlauzMeet (c) 2026 clousnamuyimba-collab and the KlauzMeet organization. All rights reserved. Proprietary: copying, hosting or redistributing without written permission is prohibited. Official site: https://klauzmeet.github.io/ */\n";
const notice = (): Plugin => ({
  name: "klauz-notice",
  apply: "build",
  generateBundle(_opts, bundle) {
    for (const file of Object.values(bundle)) if (file.type === "chunk") file.code = NOTICE + file.code;
  },
});
const csp = (): Plugin => ({
  name: "klauz-csp",
  apply: "build",
  transformIndexHtml: (html) => html.replace(/(<meta charset="UTF-8" \/>)/, `$1\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

// Served from https://<user>.github.io/klauz/ on GitHub Pages.
export default defineConfig({
  base: process.env.KLAUZ_BASE ?? "/klauz/",
  plugins: [react(), csp(), notice()],
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 900 },
  test: { environment: "node" },
});
