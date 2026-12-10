// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import { cmapBundleSource, pdfjsPartsPlugin } from "../../tools/vite-pdfjs-parts.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIST = path.join(ROOT, "node_modules/pdfjs-dist");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

async function evalBundle(src: string): Promise<Record<string, string>> {
  const mod = await import(`data:text/javascript;base64,${Buffer.from(src).toString("base64")}`);
  return mod.default;
}

test("cmapBundleSource: bcmap をすべて base64 で入れる", async () => {
  const bundle = await evalBundle(cmapBundleSource(DIST));
  const files = readdirSync(path.join(DIST, "cmaps")).filter((n) => n.endsWith(".bcmap"));
  expect(Object.keys(bundle).length).toBe(files.length);
  const name = "UniJIS-UCS2-H.bcmap";
  expect(sha(Buffer.from(bundle[name]!, "base64"))).toBe(sha(readFileSync(path.join(DIST, "cmaps", name))));
});

test("pdfjsPartsPlugin: hash は 10 字の 16 進", () => {
  expect(pdfjsPartsPlugin(DIST).hash).toMatch(/^[0-9a-f]{10}$/);
});

let out = "";
beforeAll(() => {
  out = mkdtempSync(path.join(tmpdir(), "kwc-build-"));
  execFileSync(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--outDir", out, "--emptyOutDir", "--logLevel", "error"], { cwd: ROOT });
}, 120_000);

test("build: dist に cmaps.mjs と画像を解く部品がある", () => {
  const dirs = readdirSync(path.join(out, "pdfjs"));
  expect(dirs).toHaveLength(1);
  const base = path.join(out, "pdfjs", dirs[0]!);
  expect(existsSync(path.join(base, "cmaps.mjs"))).toBe(true);
  const rel = "wasm/jbig2_nowasm_fallback.js";
  expect(sha(readFileSync(path.join(base, rel)))).toBe(sha(readFileSync(path.join(DIST, rel))));
});
