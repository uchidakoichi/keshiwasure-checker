// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { openTiff, readIfd, TiffError, walkTiff } from "../../../src/formats/tiff/ifd.ts";
import { buildTiff, GPS_IFD } from "../../helpers/tiff-builder.ts";

test("openTiff: II と MM の見出しを読む", () => {
  for (const e of ["II", "MM"] as const) {
    const t = openTiff(buildTiff(e, { entries: [{ tag: 0x0112, value: 6 }] }));
    expect(t.le).toBe(e === "II");
    const ifd = readIfd(t, t.first);
    expect(ifd.entries.map((x) => [x.tag, t.u16(x.valueOffset)])).toEqual([[0x0112, 6]]);
  }
});

test("openTiff: BigTIFF は bigtiff、見出しが違えば bad", () => {
  expect(() => openTiff(new Uint8Array([0x49, 0x49, 43, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow(expect.objectContaining({ code: "bigtiff" }));
  expect(() => openTiff(new Uint8Array([0x49, 0x49, 41, 0, 8, 0, 0, 0]))).toThrow(TiffError);
});

test("walkTiff: IFD の連なりと、Exif・GPS の IFD をたどる", () => {
  const b = buildTiff("MM", { entries: [{ tag: 271, value: "架空社" }, { tag: 34665, value: { entries: [{ tag: 36867, value: "2020:01:01 00:00:00" }] } }, { tag: 34853, value: GPS_IFD }], next: { entries: [{ tag: 513, value: 0, type: 4 }] } });
  const w = walkTiff(openTiff(b));
  expect(w.chain).toHaveLength(2);
  expect(w.sub.get(34665)?.[0]?.entries.map((x) => x.tag)).toEqual([36867]);
  expect(w.sub.get(34853)?.[0]?.entries.map((x) => x.tag)).toEqual([1, 2, 4]);
});

test("walkTiff: 循環する IFD でも止まる", () => {
  const b = buildTiff("II", { entries: [{ tag: 0x0112, value: 1 }] });
  const t = openTiff(b);
  // 次の IFD の位置に、自分自身の位置（8）を書く
  new DataView(b.buffer).setUint32(8 + 2 + 12, 8, true);
  expect(walkTiff(t).chain).toHaveLength(1);
});

test("readIfd: 範囲外の IFD は bad", () => {
  const b = buildTiff("II", { entries: [{ tag: 0x0112, value: 1 }] });
  expect(() => readIfd(openTiff(b), b.length + 10)).toThrow(expect.objectContaining({ code: "bad" }));
});

test("readIfd: 値の位置が範囲外の項目は bad", () => {
  const b = buildTiff("II", { entries: [{ tag: 271, value: "架空社の長い名前" }] });
  new DataView(b.buffer).setUint32(8 + 2 + 8, 0xfffff, true);
  expect(() => readIfd(openTiff(b), 8)).toThrow(expect.objectContaining({ code: "bad" }));
});

test("walkTiff: Exif・GPS の指し先は 1 つだけ、SubIFDs は 64 個までしか読まない", () => {
  const many = Array.from({ length: 200 }, () => 8);
  const b = buildTiff("II", { entries: [{ tag: 330, value: many }, { tag: 34665, value: [8, 8, 8] }] });
  const w = walkTiff(openTiff(b));
  expect(w.chain).toHaveLength(1);
  expect(w.sub.size).toBe(0);
});

test("walkTiff: 項目の合計が上限を超えたら bad", () => {
  // 項目 6000 個の IFD を 40 個つなぐ（合計 24 万項目）
  const ifd = (n: number, next?: import("../../helpers/tiff-builder.ts").Ifd) => ({ entries: Array.from({ length: n }, (_, k) => ({ tag: 1000 + k, value: 1 })), next });
  let chain: import("../../helpers/tiff-builder.ts").Ifd | undefined;
  for (let i = 0; i < 40; i++) chain = ifd(6000, chain);
  const big = buildTiffLarge(chain!);
  expect(() => walkTiff(openTiff(big))).toThrow(expect.objectContaining({ code: "bad" }));
});

function buildTiffLarge(ifd0: import("../../helpers/tiff-builder.ts").Ifd): Uint8Array {
  return buildTiff("II", ifd0, 1 << 23);
}
