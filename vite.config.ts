import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Served from https://<user>.github.io/klauz/ on GitHub Pages.
export default defineConfig({
  base: process.env.KLAUZ_BASE ?? "/klauz/",
  plugins: [react()],
  build: { outDir: "dist", sourcemap: false, chunkSizeWarningLimit: 900 },
  test: { environment: "node" },
});
