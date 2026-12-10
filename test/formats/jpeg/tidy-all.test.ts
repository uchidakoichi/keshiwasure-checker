// SPDX-License-Identifier: AGPL-3.0-only
// J1〜J10 をまとめて整え、別の読み方で読み直す
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { detectJpegAll } from "../../../src/formats/jpeg/detect.ts";
import { jpegHandler } from "../../../src/formats/jpeg/index.ts";
import { sanitizeJpeg } from "../../../src/formats/jpeg/sanitize.ts";
import { verifyJpeg } from "../../../src/formats/jpeg/scan.ts";
import { ascii, buildJpeg, concat, seg, XMP_PAYLOAD } from "../../helpers/jpeg-builder.ts";
import { buildTiff, GPS_IFD } from "../../helpers/tiff-builder.ts";

const THUMB = buildJpeg();
const EXIF = concat([ascii("Exif\0\0"), buildTiff("MM", {
  entries: [{ tag: 0x0112, value: 6 }, { tag: 271, value: "架空社" }, { tag: 34853, value: GPS_IFD }, { tag: 34665, value: { entries: [{ tag: 37500, value: new Uint8Array(8) }, { tag: 42033, value: "SN-0000" }] } }],
  next: { entries: [{ tag: 513, value: { blob: THUMB } }, { tag: 514, value: THUMB.length, type: 4 }] },
})]);
const JFIF_THUMB = seg(0xe0, concat([ascii("JFIF\0"), new Uint8Array([1, 1, 0, 0, 1, 0, 1, 1, 1]), new Uint8Array(3)]));
const ALL = buildJpeg({
  app0: JFIF_THUMB, exif: [EXIF],
  extra: [seg(0xe0, concat([ascii("JFXX\0"), new Uint8Array([0x10]), THUMB])), seg(0xe1, XMP_PAYLOAD), seg(0xed, ascii("Photoshop 3.0\x008BIM")), seg(0xfe, ascii("架空のコメント")), seg(0xe2, ascii("MPF\0MM\0*")), seg(0xec, ascii("Ducky\0")), seg(0xe2, ascii("ICC_PROFILE\0\x01\x01"))],
  trailing: THUMB,
});
const ALL_TYPES = new Set(["J1", "J2", "J3", "J4", "J5", "J6", "J7", "J8", "J9", "J10"]);

test("全部の型を整えると、読み直しで全部 0 件", () => {
  const out = sanitizeJpeg(ALL, { remove: ALL_TYPES, keepOrientation: true });
  const r = verifyJpeg(ALL, out, ALL_TYPES);
  expect(r.imageSame).toBe(true);
  expect(r.counts.map((c) => c.typeId).sort()).toEqual([...ALL_TYPES].sort());
  expect(r.counts.filter((c) => c.after > 0)).toEqual([]);
  expect(detectJpegAll(out).findings).toEqual([]);
});

test("向き 6 は残り、ICC は残る", () => {
  const out = sanitizeJpeg(ALL, { remove: ALL_TYPES, keepOrientation: true });
  const s = new TextDecoder("latin1").decode(out);
  expect(s).toContain("ICC_PROFILE");
  expect(s).toContain("Exif\0\0MM");
  expect(s).not.toContain("架空社");
});

test("J5 だけを整えると、XMP だけが 0 になり、ほかは残る", () => {
  const out = sanitizeJpeg(ALL, { remove: new Set(["J5"]), keepOrientation: true });
  const r = verifyJpeg(ALL, out, new Set(["J5"]));
  expect(r.counts.find((c) => c.typeId === "J5")).toMatchObject({ after: 0, kept: false });
  expect(r.counts.find((c) => c.typeId === "J7")).toMatchObject({ after: 1, kept: true });
});

test("画素の部分が 1 バイトでも変わると imageSame は false", () => {
  const out = sanitizeJpeg(ALL, { remove: ALL_TYPES, keepOrientation: true });
  out[out.length - 10] ^= 0xff;
  expect(verifyJpeg(ALL, out, ALL_TYPES).imageSame).toBe(false);
});

test("jpegHandler: 縮小画像を返す", async () => {
  expect((await jpegHandler.inspect(ALL)).thumbnails).toHaveLength(1);
});

test("scan.ts は segments・exif・detect・sanitize・tiff/ifd を import しない", () => {
  const src = readFileSync(new URL("../../../src/formats/jpeg/scan.ts", import.meta.url), "utf8");
  expect(src).not.toMatch(/from "\.\/(segments|exif|detect|sanitize)|tiff\/ifd/);
});

test("JFIF：中身が短い APP0 は区切りの外を読まず、そのまま残す", () => {
  const short = seg(0xe0, concat([ascii("JFIF\0"), new Uint8Array([1, 1, 0, 0, 1])]));
  // 短い APP0 の直後に、13・14 バイト目に当たる所が 0 でない区切りを置く
  const b = buildJpeg({ app0: short, extra: [seg(0xfe, new Uint8Array(255).fill(9))] });
  expect(detectJpegAll(b).findings.map((f) => f.typeId)).toEqual(["J7"]);
  const out = sanitizeJpeg(b, { remove: new Set(["J3"]), keepOrientation: true });
  expect(out).toEqual(b);
});

test("JFIF：見出しの後ろに余分なバイトがあれば J3 とし、整えると見出しだけになる", () => {
  const extra = seg(0xe0, concat([ascii("JFIF\0"), new Uint8Array([1, 1, 0, 0, 1, 0, 1, 0, 0]), ascii("隠れたデータのつもり")]));
  const b = buildJpeg({ app0: extra });
  expect(detectJpegAll(b).findings.map((f) => f.typeId)).toEqual(["J3"]);
  const out = sanitizeJpeg(b, { remove: new Set(["J3"]), keepOrientation: true });
  const v = verifyJpeg(b, out, new Set(["J3"]));
  expect(v.counts).toEqual([{ typeId: "J3", before: 1, after: 0, action: "remove", kept: false }]);
  expect(out[4]).toBe(0x00); expect(out[5]).toBe(16);
});
