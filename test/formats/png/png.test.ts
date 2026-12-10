// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parsePng } from "../../../src/formats/png/chunks.ts";
import { detectPng } from "../../../src/formats/png/detect.ts";
import { pngHandler } from "../../../src/formats/png/index.ts";
import { sanitizePng } from "../../../src/formats/png/sanitize.ts";
import { verifyPng } from "../../../src/formats/png/scan.ts";
import { buildPng, chunk, latin1 } from "../../helpers/png-builder.ts";
import { buildTiff, GPS_IFD } from "../../helpers/tiff-builder.ts";

const EXIF_GPS = buildTiff("MM", { entries: [{ tag: 0x0112, value: 6 }, { tag: 272, value: "架空カメラ" }, { tag: 34853, value: GPS_IFD }] });
const ALL = buildPng({
  before: [chunk("sRGB", new Uint8Array([0])), chunk("eXIf", EXIF_GPS), chunk("tEXt", latin1("Author\0Kakuu Taro")), chunk("iTXt", latin1("XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>")), chunk("tIME", new Uint8Array(7)), chunk("prVt", latin1("private"))],
  after: [chunk("zTXt", latin1("Comment\0\0x"))],
  trailing: latin1("切り取る前の画像のつもり"),
});
const ALL_TYPES = new Set(["G1", "G2", "G3", "G4", "G5"]);
const ids = (b: Uint8Array) => detectPng(b).map((f) => f.typeId).sort();

test("parsePng: 塊を読み、CRC の誤りは bad", () => {
  expect(parsePng(buildPng()).map((c) => c.type)).toEqual(["IHDR", "IDAT", "IEND"]);
  const b = buildPng();
  b[8 + 8 + 5] ^= 1; // IHDR の中身を 1 バイト変える
  expect(() => parsePng(b)).toThrow(expect.objectContaining({ code: "bad" }));
});

test("parsePng: 途中で切れた PNG・頭が違うものは bad", () => {
  const b = buildPng();
  expect(() => parsePng(b.subarray(0, b.length - 6))).toThrow(expect.objectContaining({ code: "bad" }));
  expect(() => parsePng(new Uint8Array(20))).toThrow(expect.objectContaining({ code: "bad" }));
});

test("detectPng: G1〜G5 を見つけ、GPS のある eXIf は高", () => {
  expect(ids(ALL)).toEqual(["G1", "G2", "G3", "G3", "G3", "G4", "G5"]);
  expect(detectPng(ALL).find((f) => f.typeId === "G2")!.severity).toBe("high");
  expect(ids(buildPng({ before: [chunk("sRGB", new Uint8Array([0])), chunk("pHYs", new Uint8Array(9))] }))).toEqual([]);
});

test("detectPng: 向きだけの eXIf は数えない", () => {
  expect(ids(buildPng({ before: [chunk("eXIf", buildTiff("II", { entries: [{ tag: 0x0112, value: 6 }] }))] }))).toEqual([]);
});

test("全部の型を整えると読み直しで 0 件、向きは残り、画像の塊は同じ", () => {
  const out = sanitizePng(ALL, { remove: ALL_TYPES, keepOrientation: true });
  const v = verifyPng(ALL, out, ALL_TYPES);
  expect(v.imageSame).toBe(true);
  expect(v.counts.filter((c) => c.after > 0)).toEqual([]);
  expect(v.counts.map((c) => c.typeId).sort()).toEqual([...ALL_TYPES].sort());
  expect(parsePng(out).map((c) => c.type)).toEqual(["IHDR", "sRGB", "eXIf", "IDAT", "IEND"]);
  expect(detectPng(out)).toEqual([]);
});

test("G3 だけを整えると、ほかは残る", () => {
  const out = sanitizePng(ALL, { remove: new Set(["G3"]), keepOrientation: true });
  const v = verifyPng(ALL, out, new Set(["G3"]));
  expect(v.counts.find((c) => c.typeId === "G3")).toMatchObject({ before: 3, after: 0 });
  expect(v.counts.find((c) => c.typeId === "G1")).toMatchObject({ after: 1, kept: true });
});

test("pngHandler: 頭で見分け、整えて読み直す", async () => {
  expect(pngHandler.accepts("a.png", ALL.subarray(0, 8))).toBe(true);
  const t = await pngHandler.tidy(ALL, ALL_TYPES, { keepOrientation: false });
  expect(parsePng(t.bytes).map((c) => c.type)).toEqual(["IHDR", "sRGB", "IDAT", "IEND"]);
});

test("scan.ts は chunks・detect・sanitize・tiff/ifd を import しない", () => {
  const src = readFileSync(new URL("../../../src/formats/png/scan.ts", import.meta.url), "utf8");
  expect(src).not.toMatch(/from "\.\/(chunks|detect|sanitize)|tiff\/ifd/);
});
