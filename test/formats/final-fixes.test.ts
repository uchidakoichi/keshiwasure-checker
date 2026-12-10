// SPDX-License-Identifier: AGPL-3.0-only
// 第3段の最終レビューの指摘（I1〜I6）
import { expect, test } from "vitest";
import { HandlerError } from "../../src/formats/handler.ts";
import { detectJpegAll } from "../../src/formats/jpeg/detect.ts";
import { jpegHandler } from "../../src/formats/jpeg/index.ts";
import { scanTiffImageData } from "../../src/formats/scan-tiff.ts";
import { detectTiff } from "../../src/formats/tiff/detect.ts";
import { tiffHandler } from "../../src/formats/tiff/index.ts";
import { sanitizeTiff } from "../../src/formats/tiff/sanitize.ts";
import { leftoverRemovedValues } from "../../src/formats/tiff/scan.ts";
import { ascii, buildJpeg, concat } from "../helpers/jpeg-builder.ts";
import { buildTiff, type Ifd } from "../helpers/tiff-builder.ts";

const utf16 = (s: string) => new Uint8Array([...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]).concat([0, 0]));
const page = (fill: number, extra: Ifd["entries"] = [], next?: Ifd): Ifd => ({
  entries: [{ tag: 256, value: 2 }, { tag: 257, value: 2 }, { tag: 273, value: { blob: new Uint8Array(4).fill(fill) } }, { tag: 279, value: 4, type: 4 }, ...extra],
  next,
});
const latin = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const has = (b: Uint8Array, s: string) => latin(b).includes(latin(new TextEncoder().encode(s)));

test("I1: Exif IFD を持つページが 70 あっても、全部の中身を 0 で埋める", async () => {
  let chain: Ifd | undefined;
  for (let i = 0; i < 70; i++) chain = page(i + 1, [{ tag: 34665, value: { entries: [{ tag: 37510, value: ascii(`ASCII\0\0\0kakuu-${i}-secret`) }] } }], chain);
  const b = buildTiff("II", chain!, 1 << 20);
  const t = await tiffHandler.tidy(b, new Set(["T2"]), { keepOrientation: true });
  expect(t.counts.find((c) => c.typeId === "T2")).toMatchObject({ before: 70, after: 0 });
  expect(has(t.bytes, "secret")).toBe(false);
});

test("I2: TIFF の XP 系タグ（40091〜40095）を T2 として見つけ、整える", async () => {
  const b = buildTiff("II", page(1, [{ tag: 40093, value: utf16("Kakuu Taro"), type: 1 }]));
  expect(detectTiff(b).map((f) => f.typeId)).toEqual(["T2"]);
  const t = await tiffHandler.tidy(b, new Set(["T2"]), { keepOrientation: true });
  expect(t.counts.find((c) => c.typeId === "T2")).toMatchObject({ before: 1, after: 0 });
  expect(latin(t.bytes)).not.toContain(latin(utf16("Kakuu")).slice(0, 10));
});

test("I3: JPEG の Exif が向き・XPAuthor・UserComment だけでも J2 を見つけ、整える", async () => {
  const exif = concat([ascii("Exif\0\0"), buildTiff("II", { entries: [{ tag: 0x0112, value: 6 }, { tag: 40093, value: utf16("Kakuu Taro"), type: 1 },
    { tag: 34665, value: { entries: [{ tag: 37510, value: ascii("ASCII\0\0\0kakuu comment") }] } }] })]);
  const b = buildJpeg({ exif: [exif] });
  expect(detectJpegAll(b).findings.map((f) => f.typeId)).toEqual(["J2"]);
  const t = await jpegHandler.tidy(b, new Set(["J2"]), { keepOrientation: true });
  expect(t.counts).toEqual([{ typeId: "J2", before: 1, after: 0, action: "remove", kept: false }]);
});

test("I4: 外したタグの値の並びが整えたあとに残っていれば見つける", () => {
  const b = buildTiff("II", page(1, [{ tag: 315, value: "Kakuu Taro the author" }, { tag: 34665, value: { entries: [{ tag: 37510, value: ascii("ASCII\0\0\0exif secret words") }] } }]));
  const out = sanitizeTiff(b, new Set(["T2"]));
  expect(leftoverRemovedValues(b, out, new Set(["T2"]))).toBe(0);
  // 抜いたあとの所に、元の値を書き戻す（どこからも指されないバイトとして残った形）
  const back = out.slice();
  const v = "ASCII\0\0\0exif secret words\0";
  const at = latin(b).indexOf(v);
  back.set(b.subarray(at, at + v.length), at);
  expect(leftoverRemovedValues(b, back, new Set(["T2"]))).toBeGreaterThan(0);
  // 残す型（T3）の値と同じ並びは数えない
  expect(leftoverRemovedValues(b, b, new Set(["T3"]))).toBe(0);
});

test("I5: 画像のデータの長さの合計がファイルより大きい細工は、すぐに null（保存させない）", async () => {
  const n = 2000;
  const b = buildTiff("II", { entries: [{ tag: 256, value: 2 }, { tag: 257, value: 2 }, { tag: 273, value: Array(n).fill(8) }, { tag: 279, value: Array(n).fill(1000) }, { tag: 315, value: "Kakuu" }] }, 1 << 20);
  const t0 = Date.now();
  expect(scanTiffImageData(b)).toBeNull();
  expect(Date.now() - t0).toBeLessThan(1000);
  const err = await tiffHandler.tidy(b, new Set(["T2"]), { keepOrientation: true }).then(() => null, (e) => e);
  expect(err).toBeInstanceOf(HandlerError);
});

test("I6: Photoshop のレイヤー（37724）を T4 として見つけ、整える", async () => {
  const b = buildTiff("II", page(1, [{ tag: 37724, value: ascii("Adobe Photoshop Document Data Block\0layer"), type: 7 }]));
  expect(detectTiff(b).map((f) => f.typeId)).toEqual(["T4"]);
  const t = await tiffHandler.tidy(b, new Set(["T4"]), { keepOrientation: true });
  expect(t.counts.find((c) => c.typeId === "T4")).toMatchObject({ before: 1, after: 0 });
});

test("値の並びの確かめ：値の場所の合計がファイルより大きい細工は、すぐに『確かめられない』（-1）", () => {
  // 8 バイトの値を 3000 個並べたあと、どれも同じ所の 4000 バイトを指すように書き換える
  const big = Array.from({ length: 3000 }, (_, k) => ({ tag: 50000 + k, value: new Uint8Array(8).fill(7), type: 7 }));
  const b = buildTiff("II", page(1, [{ tag: 315, value: "Kakuu Taro the author" }, ...big]), 1 << 20);
  const dv = new DataView(b.buffer);
  const ifd = dv.getUint32(4, true);
  const n = dv.getUint16(ifd, true);
  let first = -1;
  for (let k = 0; k < n; k++) {
    const p = ifd + 2 + 12 * k;
    if (dv.getUint16(p, true) < 50000) continue;
    if (first < 0) first = dv.getUint32(p + 8, true);
    dv.setUint32(p + 4, 4000, true);
    dv.setUint32(p + 8, first, true);
  }
  const t0 = Date.now();
  expect(leftoverRemovedValues(b, b, new Set(["T2"]))).toBe(-1);
  expect(Date.now() - t0).toBeLessThan(1000);
});

test("値の並びの確かめ：探す値の種類が多すぎれば『確かめられない』（-1）", () => {
  const many = Array.from({ length: 150 }, (_, k) => ({ tag: 34665, value: { entries: [{ tag: 37510, value: ascii(`ASCII\0\0\0value-number-${k}`) }, { tag: 42016, value: `unique-id-number-${k}` }] } }));
  let chain: Ifd | undefined;
  for (const e of many) chain = page(1, [e], chain);
  const b = buildTiff("II", chain!, 1 << 20);
  expect(leftoverRemovedValues(b, sanitizeTiff(b, new Set(["T2"])), new Set(["T2"]))).toBe(-1);
});

test("tiffHandler: 確かめられないときは保存させない（その旨の文）", async () => {
  const many = Array.from({ length: 150 }, (_, k) => ({ tag: 34665, value: { entries: [{ tag: 37510, value: ascii(`ASCII\0\0\0value-number-${k}`) }, { tag: 42016, value: `unique-id-number-${k}` }] } }));
  let chain: Ifd | undefined;
  for (const e of many) chain = page(1, [e], chain);
  const err = await tiffHandler.tidy(buildTiff("II", chain!, 1 << 20), new Set(["T2"]), { keepOrientation: true }).then(() => null, (e) => e);
  expect(err).toBeInstanceOf(HandlerError);
  expect(err.userMessage).toContain("確かめきれません");
});

// ---- push のときの自動レビューの指摘：一覧に無い欄を素通りさせない ----
import { detectPng } from "../../src/formats/png/detect.ts";
import { pngHandler } from "../../src/formats/png/index.ts";
import { buildPng, chunk } from "../helpers/png-builder.ts";

/** 向きの欄（274）を ASCII 40 字にして字を隠した Exif */
const hiddenInOrientation = (endian: "II" | "MM") => buildTiff(endian, { entries: [{ tag: 0x0112, value: "Kakuu Taro hidden in orientation tag" }] });

test("JPEG：向きの欄の形が普通でない（字を隠せる）Exif は J2", () => {
  expect(detectJpegAll(buildJpeg({ exif: [concat([ascii("Exif\0\0"), hiddenInOrientation("II")])] })).findings.map((f) => f.typeId)).toEqual(["J2"]);
});

test("JPEG：一覧に無い欄（50000）があれば J2、向きだけなら 0 件", async () => {
  const b = buildJpeg({ exif: [concat([ascii("Exif\0\0"), buildTiff("II", { entries: [{ tag: 0x0112, value: 6 }, { tag: 50000, value: "private" }] })])] });
  expect(detectJpegAll(b).findings.map((f) => f.typeId)).toEqual(["J2"]);
  const t = await jpegHandler.tidy(b, new Set(["J2"]), { keepOrientation: true });
  expect(t.counts).toEqual([{ typeId: "J2", before: 1, after: 0, action: "remove", kept: false }]);
  expect(detectJpegAll(t.bytes).findings).toEqual([]);
});

test("PNG：向きの欄に字を隠した eXIf は G2 で、整えると消える", async () => {
  const b = buildPng({ before: [chunk("eXIf", hiddenInOrientation("MM"))] });
  expect(detectPng(b).map((f) => f.typeId)).toEqual(["G2"]);
  const t = await pngHandler.tidy(b, new Set(["G2"]), { keepOrientation: true });
  expect(t.counts.find((c) => c.typeId === "G2")).toMatchObject({ before: 1, after: 0 });
  expect(latin(t.bytes)).not.toContain("hidden");
});

test("TIFF：一覧に無いタグ（GeoTIFF 33550・独自 65000）は T7 で、整えると消え、画像は同じ", async () => {
  const b = buildTiff("II", page(1, [{ tag: 33550, value: { rational: [[1, 1], [1, 1], [0, 1]] } }, { tag: 65000, value: "private scanner info" }]));
  expect(detectTiff(b).map((f) => f.typeId)).toEqual(["T7"]);
  const t = await tiffHandler.tidy(b, new Set(["T7"]), { keepOrientation: true });
  expect(t.counts.find((c) => c.typeId === "T7")).toMatchObject({ before: 1, after: 0 });
  expect(latin(t.bytes)).not.toContain("scanner");
});

test("TIFF：Exif IFD を SHORT（3）で指していても、中身を 0 で埋める", async () => {
  const b = buildTiff("II", page(1, [{ tag: 34665, value: { entries: [{ tag: 37510, value: ascii("ASCII\0\0\0short pointer secret") }] } }]));
  const dv = new DataView(b.buffer);
  const ifd = dv.getUint32(4, true);
  for (let k = 0; k < dv.getUint16(ifd, true); k++) {
    const p = ifd + 2 + 12 * k;
    if (dv.getUint16(p, true) !== 34665) continue;
    const at = dv.getUint32(p + 8, true);
    dv.setUint16(p + 2, 3, true);
    dv.setUint32(p + 8, 0, true);
    dv.setUint16(p + 8, at, true);
  }
  expect(detectTiff(b).map((f) => f.typeId)).toEqual(["T2"]);
  const t = await tiffHandler.tidy(b, new Set(["T2"]), { keepOrientation: true });
  expect(latin(t.bytes)).not.toContain("short pointer secret");
});
