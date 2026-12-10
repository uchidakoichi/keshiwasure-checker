// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { pdfjsPartsPlugin } from "./tools/vite-pdfjs-parts.ts";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const parts = pdfjsPartsPlugin(fileURLToPath(new URL("./node_modules/pdfjs-dist", import.meta.url)));

export default defineConfig({
  base: "./",
  plugins: [parts.plugin],
  define: { __APP_VERSION__: JSON.stringify(version), __PDFJS_PARTS_HASH__: JSON.stringify(parts.hash) },
  build: { outDir: "dist", modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
  worker: { format: "es" },
  test: { include: ["test/**/*.test.ts"], testTimeout: 60_000 },
});
