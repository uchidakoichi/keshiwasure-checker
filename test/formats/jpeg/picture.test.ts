// SPDX-License-Identifier: AGPL-3.0-only
// 庁内PC の見本 No.06（02_写真_位置情報あり_向き6.jpg）の作り：目で向きが分かる絵に、位置情報と向き 6 を入れる
import { expect, test } from "vitest";
import { detectJpeg } from "../../../src/formats/jpeg/detect.ts";
import { readExif } from "../../../src/formats/jpeg/exif.ts";
import { sanitizeJpeg } from "../../../src/formats/jpeg/sanitize.ts";
import { parseJpeg } from "../../../src/formats/jpeg/segments.ts";
import { buildExifPayload } from "../../helpers/jpeg-builder.ts";
import { ARROW_LEFT, buildPictureJpeg } from "../../helpers/jpeg-picture.ts";

const b = buildPictureJpeg(ARROW_LEFT, 3, buildExifPayload({ endian: "MM", gps: true, orientation: 6 }));
const pixels = (x: Uint8Array) => parseJpeg(x).filter((s) => s.kind === "image" || s.kind === "eoi").map((s) => [...x.subarray(s.start, s.end)]);
const exifPayload = (x: Uint8Array) => { const s = parseJpeg(x).find((s) => s.kind === "app1_exif")!; return x.subarray(s.payloadStart, s.end); };

test("矢印の見本：位置情報が見つかり、整えると位置情報が消え、向き 6 と絵はそのまま", () => {
  expect(detectJpeg(b).map((f) => f.typeId)).toContain("J1");
  const t = sanitizeJpeg(b, { remove: new Set(["J1", "J2"]), keepOrientation: true });
  expect(detectJpeg(t).map((f) => f.typeId)).not.toContain("J1");
  expect(readExif(exifPayload(t)).orientation).toBe(6);
  expect(pixels(t)).toEqual(pixels(b));
});
