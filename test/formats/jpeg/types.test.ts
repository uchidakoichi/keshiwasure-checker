// SPDX-License-Identifier: AGPL-3.0-only
// J2〜J10 を見つける（架空の内容の合成 JPEG）
import { expect, test } from "vitest";
import { detectJpegAll } from "../../../src/formats/jpeg/detect.ts";
import { ascii, buildJpeg, concat, seg, XMP_PAYLOAD } from "../../helpers/jpeg-builder.ts";
import { buildTiff, GPS_IFD, type Ifd } from "../../helpers/tiff-builder.ts";

const THUMB = buildJpeg();
const exif = (ifd0: Ifd) => concat([ascii("Exif\0\0"), buildTiff("II", ifd0)]);
const ids = (b: Uint8Array) => detectJpegAll(b).findings.map((f) => f.typeId);

test("J2: IFD0 の機種名・Exif IFD の撮影日時は撮影情報", () => {
  expect(ids(buildJpeg({ exif: [exif({ entries: [{ tag: 272, value: "架空カメラ" }] })] }))).toEqual(["J2"]);
  expect(ids(buildJpeg({ exif: [exif({ entries: [{ tag: 34665, value: { entries: [{ tag: 36867, value: "2020:01:01 00:00:00" }] } }] })] }))).toEqual(["J2"]);
});

test("J1・J2・J3・J4 は 1 つの Exif の中でそれぞれ数え、group は Exif", () => {
  const e = exif({
    entries: [{ tag: 271, value: "架空社" }, { tag: 34853, value: GPS_IFD }, { tag: 34665, value: { entries: [{ tag: 37500, value: new Uint8Array(8) }] } }],
    next: { entries: [{ tag: 513, value: { blob: THUMB } }, { tag: 514, value: THUMB.length, type: 4 }] },
  });
  const r = detectJpegAll(buildJpeg({ exif: [e] }));
  expect(r.findings.map((f) => f.typeId).sort()).toEqual(["J1", "J2", "J3", "J4"]);
  expect(new Set(r.findings.map((f) => f.group))).toEqual(new Set(["Exif"]));
  expect(r.thumbnails).toHaveLength(1);
  expect(r.thumbnails[0]).toEqual(THUMB);
});

test("J3: JFIF 拡張（JFXX）の縮小画像・JFIF の縮小画像の寸法", () => {
  expect(ids(buildJpeg({ extra: [seg(0xe0, concat([ascii("JFXX\0"), new Uint8Array([0x10]), THUMB]))] }))).toEqual(["J3"]);
  const jfif = concat([ascii("JFIF\0"), new Uint8Array([1, 1, 0, 0, 1, 0, 1, 1, 1]), new Uint8Array(3)]);
  expect(ids(buildJpeg({ app0: seg(0xe0, jfif) }))).toEqual(["J3"]);
});

test("J5〜J10：XMP・IPTC・COM・MPF・EOI の後ろ・そのほかの APPn", () => {
  expect(ids(buildJpeg({ extra: [seg(0xe1, XMP_PAYLOAD)] }))).toEqual(["J5"]);
  expect(ids(buildJpeg({ extra: [seg(0xed, ascii("Photoshop 3.0\0" + "8BIM"))] }))).toEqual(["J6"]);
  expect(ids(buildJpeg({ extra: [seg(0xfe, ascii("架空のコメント"))] }))).toEqual(["J7"]);
  expect(ids(buildJpeg({ extra: [seg(0xe2, ascii("MPF\0MM\0*"))], trailing: THUMB })).sort()).toEqual(["J8", "J9"]);
  expect(ids(buildJpeg({ trailing: ascii("余分なデータ") }))).toEqual(["J9"]);
  expect(ids(buildJpeg({ extra: [seg(0xec, ascii("Ducky\0"))] }))).toEqual(["J10"]);
});

test("MPF があるときの J8・J9 は group MPF、無いときの J9 は group なし", () => {
  const withMpf = detectJpegAll(buildJpeg({ extra: [seg(0xe2, ascii("MPF\0MM\0*"))], trailing: THUMB })).findings;
  expect(withMpf.every((f) => f.group === "MPF")).toBe(true);
  expect(detectJpegAll(buildJpeg({ trailing: THUMB })).findings[0]!.group).toBeUndefined();
});

test("ICC・Adobe・JFIF（縮小画像なし）は数えない", () => {
  expect(ids(buildJpeg({ extra: [seg(0xe2, ascii("ICC_PROFILE\0\x01\x01")), seg(0xee, ascii("Adobe\0\x64"))] }))).toEqual([]);
});

test("Exif の IFD が範囲外を指しても止まらず JpegError", () => {
  const e = exif({ entries: [{ tag: 271, value: "架空社の長い名前です" }] });
  new DataView(e.buffer).setUint32(6 + 8 + 2 + 8, 0xfffff, true);
  expect(() => detectJpegAll(buildJpeg({ exif: [e] }))).toThrow(expect.objectContaining({ code: "bad_length" }));
});
