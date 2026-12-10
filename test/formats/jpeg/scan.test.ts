// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { jpegHandler } from "../../../src/formats/jpeg/index.ts";
import { sanitizeJpeg } from "../../../src/formats/jpeg/sanitize.ts";
import { scanGpsMarks, verifyJpeg } from "../../../src/formats/jpeg/scan.ts";
import { buildExifPayload, buildJpeg } from "../../helpers/jpeg-builder.ts";

const gps = buildJpeg({ exif: [buildExifPayload({ endian: "MM", gps: true, orientation: 6 })] });
const J1 = new Set(["J1"]);

test("scanGpsMarks: GPS 入りで1、整えたあとで0", () => {
  expect(scanGpsMarks(gps)).toBe(1);
  expect(scanGpsMarks(sanitizeJpeg(gps, { remove: J1, keepOrientation: true }))).toBe(0);
});

test("scanGpsMarks: Exif が2つで両方に GPS なら2", () => {
  const b = buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true }), buildExifPayload({ endian: "MM", gps: true })] });
  expect(scanGpsMarks(b)).toBe(2);
});

test("verifyJpeg: J1 の前1→後0", () => {
  const after = sanitizeJpeg(gps, { remove: J1, keepOrientation: true });
  expect(verifyJpeg(gps, after, J1).counts).toEqual([{ typeId: "J1", before: 1, after: 0, action: "remove", kept: false }]);
});

test("verifyJpeg: 印を外した型は kept: true で after は before と同じ", () => {
  const after = sanitizeJpeg(gps, { remove: new Set(), keepOrientation: true });
  expect(verifyJpeg(gps, after, new Set()).counts).toEqual([{ typeId: "J1", before: 1, after: 1, action: "remove", kept: true }]);
});

test("scan.ts は segments・exif を import しない", () => {
  const src = readFileSync(new URL("../../../src/formats/jpeg/scan.ts", import.meta.url), "utf8");
  expect(src).not.toMatch(/from "\.\/segments/);
  expect(src).not.toMatch(/from "\.\/exif/);
  expect(src).not.toMatch(/from "\.\/detect/);
});

test("jpegHandler.accepts: 拡張子が .jpg でも中身が PNG なら false", () => {
  expect(jpegHandler.accepts("a.jpg", new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
});

test("jpegHandler.accepts: .JPEG の大文字でも中身が JPEG なら true", () => {
  expect(jpegHandler.accepts("写真.JPEG", gps.subarray(0, 4))).toBe(true);
});
