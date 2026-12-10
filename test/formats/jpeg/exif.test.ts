// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { readExif } from "../../../src/formats/jpeg/exif.ts";
import { JpegError } from "../../../src/formats/jpeg/segments.ts";
import { buildExifPayload } from "../../helpers/jpeg-builder.ts";

test("readExif: II で GPS と向きを読む", () => {
  expect(readExif(buildExifPayload({ endian: "II", gps: true, orientation: 6 }))).toEqual({ endian: "II", hasGps: true, orientation: 6 });
});

test("readExif: MM でも GPS を見つける", () => {
  expect(readExif(buildExifPayload({ endian: "MM", gps: true })).hasGps).toBe(true);
});

test("readExif: GPS が無ければ false", () => {
  expect(readExif(buildExifPayload({ endian: "II", gps: false }))).toEqual({ endian: "II", hasGps: false, orientation: null });
});

test("readExif: IFD の指し先が外なら JpegError", () => {
  const p = buildExifPayload({ endian: "MM", gps: true });
  p.set([0xff, 0xff, 0xff, 0x00], 6 + 4); // TIFF の見出しの IFD0 の位置
  expect(() => readExif(p)).toThrow(JpegError);
});
