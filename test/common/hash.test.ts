// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { sha256Hex } from "../../src/common/hash.ts";

test('sha256Hex: "abc"', async () => {
  expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("sha256Of：Blob を少しずつ読んだ結果が、まとめて出した結果と同じ（0 バイト・8MB ちょうど・8MB＋1）", async () => {
  const { sha256Of, HASH_CHUNK } = await import("../../src/common/hash.ts");
  for (const n of [0, HASH_CHUNK, HASH_CHUNK + 1]) {
    const b = new Uint8Array(n).map((_, i) => (i * 31) & 0xff);
    expect(await sha256Of(new Blob([b]))).toBe(await sha256Hex(b));
    expect(await sha256Of(b)).toBe(await sha256Hex(b));
  }
});
