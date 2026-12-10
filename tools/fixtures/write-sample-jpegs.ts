// SPDX-License-Identifier: AGPL-3.0-only
// 画面の確かめ用に、架空の JPEG・PNG・TIFF を local/samples/ に書く（local/ は .gitignore 済み）。
import { mkdirSync, writeFileSync } from "node:fs";
import { ascii, buildExifPayload, buildJpeg, concat, seg, XMP_PAYLOAD } from "../../test/helpers/jpeg-builder.ts";
import { buildPng, chunk, latin1 } from "../../test/helpers/png-builder.ts";
import { buildTiff, GPS_IFD, type Ifd } from "../../test/helpers/tiff-builder.ts";

const THUMB = buildJpeg();
const EXIF_ALL = concat([ascii("Exif\0\0"), buildTiff("MM", {
  entries: [{ tag: 0x0112, value: 6 }, { tag: 271, value: "架空社" }, { tag: 34853, value: GPS_IFD }, { tag: 34665, value: { entries: [{ tag: 37500, value: new Uint8Array(8) }] } }],
  next: { entries: [{ tag: 513, value: { blob: THUMB } }, { tag: 514, value: THUMB.length, type: 4 }] },
})]);
const tiffPage = (fill: number, extra: Ifd["entries"] = [], next?: Ifd): Ifd => ({
  entries: [{ tag: 256, value: 8 }, { tag: 257, value: 8 }, { tag: 258, value: 8 }, { tag: 259, value: 1 }, { tag: 262, value: 1 },
    { tag: 273, value: { blob: new Uint8Array(64).fill(fill) } }, { tag: 277, value: 1 }, { tag: 278, value: 8 }, { tag: 279, value: 64, type: 4 }, ...extra],
  next,
});

const dir = new URL("../../local/samples/", import.meta.url);
mkdirSync(dir, { recursive: true });
const samples: Record<string, Uint8Array> = {
  "見本_位置情報あり.jpg": buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] }),
  "見本_位置情報あり_向き6.jpg": buildJpeg({ exif: [buildExifPayload({ endian: "MM", gps: true, orientation: 6 })] }),
  "見本_位置情報なし.jpg": buildJpeg({ exif: [buildExifPayload({ endian: "II" })] }),
  "見本_全部の型.jpg": buildJpeg({ exif: [EXIF_ALL], extra: [seg(0xe1, XMP_PAYLOAD), seg(0xfe, ascii("kakuu comment")), seg(0xec, ascii("Ducky\0"))], trailing: THUMB }),
  "見本_全部の型.png": buildPng({ before: [chunk("eXIf", buildTiff("MM", { entries: [{ tag: 272, value: "架空カメラ" }, { tag: 34853, value: GPS_IFD }] })), chunk("tEXt", latin1("Author\0Kakuu Taro")), chunk("tIME", new Uint8Array(7))], trailing: latin1("trailing") }),
  "見本_2ページ.tif": buildTiff("II", tiffPage(0x80, [{ tag: 269, value: "C:/架空/文書.tif" }, { tag: 315, value: "架空 太郎" }, { tag: 34853, value: GPS_IFD }], tiffPage(0x40))),
};
for (const [name, bytes] of Object.entries(samples)) writeFileSync(new URL(name, dir), bytes);
console.log(`wrote ${Object.keys(samples).length} files to local/samples/`);
