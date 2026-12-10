// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { detectJpeg } from "../../../src/formats/jpeg/detect.ts";
import { readExif } from "../../../src/formats/jpeg/exif.ts";
import { buildMinimalExif, sanitizeJpeg } from "../../../src/formats/jpeg/sanitize.ts";
import { parseJpeg } from "../../../src/formats/jpeg/segments.ts";
import { buildExifPayload, buildJpeg } from "../../helpers/jpeg-builder.ts";

const J1 = { remove: new Set(["J1"]), keepOrientation: true };
const withGps = (orientation?: number) => buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation })] });
const exifSegs = (b: Uint8Array) => parseJpeg(b).filter((s) => s.kind === "app1_exif");
const pixelPart = (b: Uint8Array) => parseJpeg(b).filter((s) => s.kind === "image" || s.kind === "eoi").map((s) => [...b.subarray(s.start, s.end)]);

test("sanitizeJpeg: J1 を外すと GPS が消える", () => {
  expect(detectJpeg(sanitizeJpeg(withGps(), J1)).filter((f) => f.typeId === "J1")).toHaveLength(0);
});

test("sanitizeJpeg: 画像の部分は1バイトも変わらない", () => {
  const b = withGps(6);
  expect(pixelPart(sanitizeJpeg(b, J1))).toEqual(pixelPart(b));
});

test("sanitizeJpeg: 向き 6 を残す", () => {
  const out = sanitizeJpeg(withGps(6), J1);
  const s = exifSegs(out);
  expect(s).toHaveLength(1);
  expect(readExif(out.subarray(s[0].payloadStart, s[0].end))).toMatchObject({ orientation: 6, hasGps: false });
});

test("sanitizeJpeg: 向きが 1 か無ければ Exif ごと外す", () => {
  expect(exifSegs(sanitizeJpeg(withGps(1), J1))).toHaveLength(0);
  expect(exifSegs(sanitizeJpeg(withGps(), J1))).toHaveLength(0);
});

test("sanitizeJpeg: keepOrientation=false なら向きも消す", () => {
  expect(exifSegs(sanitizeJpeg(withGps(6), { remove: new Set(["J1"]), keepOrientation: false }))).toHaveLength(0);
});

test("sanitizeJpeg: remove が空なら元と同じバイト列", () => {
  const b = withGps(6);
  expect([...sanitizeJpeg(b, { remove: new Set(), keepOrientation: true })]).toEqual([...b]);
});

test("sanitizeJpeg: 元の配列を書き換えない", () => {
  const b = withGps(6);
  const copy = b.slice();
  sanitizeJpeg(b, J1);
  expect([...b]).toEqual([...copy]);
});

test("sanitizeJpeg: Exif の位置に入れ直す（JFIF の後ろ）", () => {
  const k = parseJpeg(sanitizeJpeg(withGps(6), J1)).map((s) => s.kind);
  expect(k.slice(0, 3)).toEqual(["soi", "app0_jfif", "app1_exif"]);
});

test("buildMinimalExif: 決まった形", () => {
  expect([...buildMinimalExif(6)]).toEqual([
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]);
});
