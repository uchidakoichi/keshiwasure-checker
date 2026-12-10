// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { JpegError, parseJpeg } from "../../../src/formats/jpeg/segments.ts";
import { buildExifPayload, buildJpeg } from "../../helpers/jpeg-builder.ts";

const kinds = (b: Uint8Array) => parseJpeg(b).map((s) => s.kind);
const code = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof JpegError ? e.code : String(e); } return "no error"; };

test("parseJpeg: 区切りを順に読む", () => {
  expect(kinds(buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] }))).toEqual(["soi", "app0_jfif", "app1_exif", "image", "eoi"]);
});

test("parseJpeg: 末尾のデータを trailing にする", () => {
  const segs = parseJpeg(buildJpeg({ trailing: new Uint8Array([1, 2, 3]) }));
  const last = segs[segs.length - 1];
  expect(last.kind).toBe("trailing");
  expect(last.end - last.start).toBe(3);
});

test("parseJpeg: SOI でなければ JpegError(\"not_jpeg\")", () => {
  expect(code(() => parseJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))).toBe("not_jpeg");
});

test("parseJpeg: 長さが範囲外なら JpegError", () => {
  const b = buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] });
  const app1 = parseJpeg(b).find((s) => s.kind === "app1_exif")!;
  const bad = b.slice();
  bad[app1.start + 2] = 0xff; bad[app1.start + 3] = 0xff;
  expect(code(() => parseJpeg(bad))).toBe("bad_length");
  expect(code(() => parseJpeg(b.subarray(0, b.length - 2)))).toBe("truncated");
});

test("parseJpeg: XMP の APP1 を exif と呼ばない", () => {
  const k = kinds(buildJpeg({ xmpBeforeExif: true, exif: [buildExifPayload({ endian: "MM" })] }));
  expect(k).toContain("app1_xmp");
  expect(k).toContain("app1_exif");
  expect(k.indexOf("app1_xmp")).toBeLessThan(k.indexOf("app1_exif"));
});

test("parseJpeg: 画像の部分は SOS から EOI の前まで隙間なく覆う", () => {
  const b = buildJpeg();
  const segs = parseJpeg(b);
  for (let i = 1; i < segs.length; i++) expect(segs[i].start).toBe(segs[i - 1].end);
  expect(segs[segs.length - 1].end).toBe(b.length);
});
