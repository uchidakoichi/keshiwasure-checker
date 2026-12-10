// SPDX-License-Identifier: AGPL-3.0-only
// 「残してよい形の欄」の一覧を、型・数・指し先の形まで縛る（自動のセキュリティレビューの指摘）
import { expect, test } from "vitest";
import { detectJpegAll } from "../../src/formats/jpeg/detect.ts";
import { jpegHandler } from "../../src/formats/jpeg/index.ts";
import { detectPng } from "../../src/formats/png/detect.ts";
import { pngHandler } from "../../src/formats/png/index.ts";
import { detectTiff } from "../../src/formats/tiff/detect.ts";
import { tiffHandler } from "../../src/formats/tiff/index.ts";
import { ascii, buildJpeg, concat } from "../helpers/jpeg-builder.ts";
import { buildPng, chunk } from "../helpers/png-builder.ts";
import { buildTiff, type Ifd } from "../helpers/tiff-builder.ts";

const THUMB = buildJpeg();
const latin = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const exifJpeg = (ifd0: Ifd) => buildJpeg({ exif: [concat([ascii("Exif\0\0"), buildTiff("II", ifd0)])] });
const page = (extra: Ifd["entries"] = []): Ifd => ({ entries: [{ tag: 256, value: 2 }, { tag: 257, value: 2 }, { tag: 273, value: { blob: new Uint8Array(4).fill(9) } }, { tag: 279, value: 4, type: 4 }, ...extra] });

test("PNG：eXIf の IFD1 の縮小画像は G2 で、整えると消える", async () => {
  const exif = buildTiff("II", { entries: [{ tag: 274, value: 1 }], next: { entries: [{ tag: 513, value: { blob: THUMB } }, { tag: 514, value: THUMB.length, type: 4 }] } });
  const b = buildPng({ before: [chunk("eXIf", exif)] });
  expect(detectPng(b).map((f) => f.typeId)).toEqual(["G2"]);
  const t = await pngHandler.tidy(b, new Set(["G2"]), { keepOrientation: true });
  expect(t.counts.find((c) => c.typeId === "G2")).toMatchObject({ before: 1, after: 0 });
});

test("IFD0 に縮小画像の位置（513・514）があれば J2・G2", () => {
  const ifd0: Ifd = { entries: [{ tag: 274, value: 1 }, { tag: 513, value: { blob: THUMB } }, { tag: 514, value: THUMB.length, type: 4 }] };
  expect(detectJpegAll(exifJpeg(ifd0)).findings.map((f) => f.typeId)).toEqual(["J2"]);
  expect(detectPng(buildPng({ before: [chunk("eXIf", buildTiff("II", ifd0))] })).map((f) => f.typeId)).toEqual(["G2"]);
});

test("一覧の欄でも、型が字（ASCII）なら J2。整えると消える", async () => {
  const b = exifJpeg({ entries: [{ tag: 274, value: 1 }, { tag: 282, value: "Kakuu Taro in resolution" }] });
  expect(detectJpegAll(b).findings.map((f) => f.typeId)).toEqual(["J2"]);
  const t = await jpegHandler.tidy(b, new Set(["J2"]), { keepOrientation: true });
  expect(latin(t.bytes)).not.toContain("Kakuu");
});

test("Exif IFD の位置が SHORT で書かれていれば J2（たどれない形）", () => {
  const b = exifJpeg({ entries: [{ tag: 274, value: 1 }, { tag: 34665, value: 8 }] });
  expect(detectJpegAll(b).findings.map((f) => f.typeId)).toEqual(["J2"]);
});

test("Interoperability IFD に一覧の外の欄があれば J2", () => {
  const b = exifJpeg({ entries: [{ tag: 274, value: 1 }, { tag: 34665, value: { entries: [{ tag: 40965, value: { entries: [{ tag: 1, value: "R98" }, { tag: 50000, value: "Kakuu private" }] } }] } }] });
  expect(detectJpegAll(b).findings.map((f) => f.typeId)).toEqual(["J2"]);
});

test("Interoperability IFD が普通の形（R98 だけ）なら 0 件", () => {
  const b = exifJpeg({ entries: [{ tag: 274, value: 1 }, { tag: 34665, value: { entries: [{ tag: 36864, value: ascii("0232"), type: 7 }, { tag: 40965, value: { entries: [{ tag: 1, value: "R98" }] } }] } }] });
  expect(detectJpegAll(b).findings).toEqual([]);
});

test("TIFF：画像の欄（282）が字（ASCII）なら T7 で、整えると消える。数の 282 は残る", async () => {
  const b = buildTiff("II", page([{ tag: 282, value: "Kakuu Taro in resolution" }]));
  expect(detectTiff(b).map((f) => f.typeId)).toEqual(["T7"]);
  const t = await tiffHandler.tidy(b, new Set(["T7"]), { keepOrientation: true });
  expect(latin(t.bytes)).not.toContain("Kakuu");
  expect(detectTiff(buildTiff("II", page([{ tag: 282, value: { rational: [[72, 1]] } }])))).toEqual([]);
});

test("TIFF：独自のタグ（型 13＝IFD）が指す IFD の中身も 0 で埋める", async () => {
  const b = buildTiff("II", page([{ tag: 50000, value: { entries: [{ tag: 1, value: "Kakuu private ifd secret" }] } }]));
  const dv = new DataView(b.buffer);
  const ifd = dv.getUint32(4, true);
  for (let k = 0; k < dv.getUint16(ifd, true); k++) if (dv.getUint16(ifd + 2 + 12 * k, true) === 50000) dv.setUint16(ifd + 2 + 12 * k + 2, 13, true);
  expect(detectTiff(b).map((f) => f.typeId)).toEqual(["T7"]);
  const t = await tiffHandler.tidy(b, new Set(["T7"]), { keepOrientation: true });
  expect(latin(t.bytes)).not.toContain("secret");
});

test("TIFF：同じ番号の欄が 2 つ（数の 282 と字の 282）でも、読み直しは T7 を数える", async () => {
  const { countTiffTypes } = await import("../../src/formats/tiff/scan.ts");
  const b = buildTiff("II", page([{ tag: 282, value: { rational: [[72, 1]] } }, { tag: 283, value: "Kakuu hidden twin" }]));
  // 283 を 282 に書き換えて、同じ番号の欄を 2 つにする
  const dv = new DataView(b.buffer);
  const ifd = dv.getUint32(4, true);
  for (let k = 0; k < dv.getUint16(ifd, true); k++) if (dv.getUint16(ifd + 2 + 12 * k, true) === 283) dv.setUint16(ifd + 2 + 12 * k, 282, true);
  expect(countTiffTypes(b).T7).toBe(1);
});
