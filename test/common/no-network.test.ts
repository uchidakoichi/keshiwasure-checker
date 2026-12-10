// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const SRC = new URL("../../src/", import.meta.url).pathname;
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const NET = /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource)\b/;

test("no-network: fetch・XMLHttpRequest・WebSocket・sendBeacon・EventSource は src/common/api.ts にしか無い", () => {
  const hits = files(SRC).filter((f) => !f.endsWith(join("common", "api.ts")) && !f.endsWith(MEMORY_BINARY) && NET.test(readFileSync(f, "utf8")));
  expect(hits).toEqual([]);
});

// PDF.js が CMap を頼むときのメソッドの名前が fetch に決まっている（BinaryDataFactory の形）。この 1 ファイルだけは、
// その名前を「プロパティの名前の字」として持つ。呼び出し（fetch( ）や、ほかの通信の仕組みは無いことを確かめる
const MEMORY_BINARY = join("formats", "pdf", "memory-binary-data.ts");
test("no-network: memory-binary-data.ts の fetch は PDF.js へ答えるプロパティの名前だけ", () => {
  const src = readFileSync(join(SRC, MEMORY_BINARY), "utf8").replace(/^\s*\/\/.*$/gm, "");
  expect([...src.matchAll(/\bfetch\b/g)]).toHaveLength(1);
  expect(src).toContain('defineProperty(this, "fetch"');
  expect(src).not.toMatch(/\b(XMLHttpRequest|WebSocket|sendBeacon|EventSource)\b|fetch\s*\(/);
});

test('no-network: api.ts の fetch の行き先は "/api/" で始まる字だけ', () => {
  const src = readFileSync(join(SRC, "common", "api.ts"), "utf8");
  const calls = [...src.matchAll(/fetch\(([^,)]*)/g)].map((m) => m[1].trim());
  expect(calls.length).toBeGreaterThan(0);
  for (const c of calls) expect(c).toMatch(/^[`"']\/api\//);
});
