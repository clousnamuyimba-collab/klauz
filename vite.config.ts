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
  "connect-src 'self' wss: ws://localhost:* https://api.anthropic.com",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");
const csp = (): Plugin => ({
  name: "klauz-csp",
  apply: "build",
  transformIndexHtml: (html) => html.replace(/(<meta charset="UTF-8" \/>)/, `$1\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

// Served from https://<user>.github.io/klauz/ on GitHub Pages.
export default defineConfig({
  base: process.env.KLAUZ_BASE ?? "/klauz/",
  plugins: [react(), csp()],
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 900 },
  test: { environment: "node" },
});
