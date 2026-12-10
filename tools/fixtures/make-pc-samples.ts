// SPDX-License-Identifier: AGPL-3.0-only
// 庁内PC で試すための架空の見本を書く（配る ZIP の「見本」フォルダに入れる。docs/pc-test.md の番号と合わせる）。
// 中身はどれも架空のもの（人名は「架空 太郎」など、場所は東京駅の付近の座標、会社名は「架空社」）。
// 使い方：node tools/fixtures/make-pc-samples.ts <出力先のフォルダ>
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ascii, buildExifPayload, buildJpeg, concat, seg, XMP_PAYLOAD } from "../../test/helpers/jpeg-builder.ts";
import { ARROW_LEFT, buildPictureJpeg } from "../../test/helpers/jpeg-picture.ts";
import { buildMp4, trak, udtaText, xmpPacket, xmpUuid } from "../../test/helpers/mp4-builder.ts";
import { sampleDocm, sampleDocx, samplePptx, sampleXlsx } from "../../test/helpers/office-samples.ts";
import { buildPng, chunk, latin1 } from "../../test/helpers/png-builder.ts";
import { buildTiff, GPS_IFD, type Ifd } from "../../test/helpers/tiff-builder.ts";
import { buildZip, extraField, SJIS_NIHONGO_TXT } from "../../test/helpers/zip-builder.ts";

const out = process.argv[2];
if (!out) throw new Error("出力先のフォルダを指定してください");
const enc = (s: string) => new TextEncoder().encode(s);
const vendor = (p: string) => readFileSync(new URL(`../../vendor/omamori/fixtures/${p}`, import.meta.url));

// JPEG：位置・機種・向き・メーカーの欄・縮小画像・XMP・コメント・アプリの欄・後ろのデータ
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
const gps = buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation: 1 })] });
const LOC = "+35.6812+139.7671+010.000/";
const UTF8 = 0x800;
const inner = buildZip([{ name: "中の写真.jpg", flags: UTF8, data: gps }, { name: "Thumbs.db", data: new Uint8Array(16) }]);

export const PC_SAMPLES: Record<string, Uint8Array> = {
  "01_写真_全部の型.jpg": buildJpeg({ exif: [EXIF_ALL], extra: [seg(0xe1, XMP_PAYLOAD), seg(0xfe, ascii("kakuu comment")), seg(0xec, ascii("Ducky\0"))], trailing: THUMB }),
  // 保存の向きでは左を指す矢印。向き 6 で正しく表示されれば、上を指す（No.06 で目で確かめる）
  "02_写真_位置情報あり_向き6.jpg": buildPictureJpeg(ARROW_LEFT, 3, buildExifPayload({ endian: "MM", gps: true, orientation: 6 })),
  "03_画像_全部の型.png": buildPng({ before: [chunk("eXIf", buildTiff("MM", { entries: [{ tag: 272, value: "架空カメラ" }, { tag: 34853, value: GPS_IFD }] })), chunk("tEXt", latin1("Author\0Kakuu Taro")), chunk("tIME", new Uint8Array(7))], trailing: latin1("trailing") }),
  "04_画像_2ページ.tif": buildTiff("II", tiffPage(0x80, [{ tag: 269, value: "C:/架空/文書.tif" }, { tag: 315, value: "架空 太郎" }, { tag: 34853, value: GPS_IFD }], tiffPage(0x40))),
  "05_PDF_文書情報あり.pdf": vendor("p1/p1-02-all-standard.pdf"),
  "06_PDF_古い版が残る.pdf": vendor("p5/p5-03-content-replaced.pdf"),
  "07_Word_全部の型.docx": sampleDocx(),
  "08_Excel_全部の型.xlsx": sampleXlsx(),
  "09_PowerPoint_全部の型.pptx": samplePptx(),
  "10_Word_マクロ付き.docm": sampleDocm(),
  "11_ZIP_まとめ.zip": buildZip([
    { name: "写真/", flags: UTF8, method: 0 },
    { name: "写真/現場.jpg", flags: UTF8, data: gps, extra: new Uint8Array([...extraField(0x000a, new Array(32).fill(0)), ...extraField(0x7875, [1, 4, 0xe8, 3, 0, 0, 4, 0xe8, 3, 0, 0])]) },
    { name: "写真/Thumbs.db", flags: UTF8, data: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(504).fill(0)]) },
    { name: "desktop.ini", data: enc("[.ShellClassInfo]\r\n") },
    { name: "__MACOSX/._desktop.ini", data: enc("Mac OS X") },
    { name: "報告書.pdf", flags: UTF8, data: vendor("p1/p1-01-author-name.pdf") },
    { name: "部外秘_案内.docx", flags: UTF8, data: sampleDocx() },
    { name: "名簿.csv", flags: UTF8, data: enc("氏名,電話\r\n架空 太郎,090-0000-1234\r\n") },
    { name: SJIS_NIHONGO_TXT, data: enc("Shift_JIS の名前のファイルです。\r\n") },
    { name: "まとめ.zip", flags: UTF8, data: inner },
  ], "架空の ZIP のコメント"),
  "12_CSV_名簿.csv": enc("氏名,電話,メール\r\n架空 太郎,090-0000-1234,taro@example.jp\r\n架空 花子,03-0000-5678,hanako@example.jp\r\n"),
  // 名前の頭が = のファイル：確認の記録の CSV を Excel で開いたときに、式にならないかを見る
  "=13_テキスト_式の形の名前.txt": enc("架空のメモです。共有の場所：\\\\example-server\\共有\\資料.xlsx\r\n"),
  "14_動画_位置情報あり.mp4": buildMp4({
    created: 3_850_000_000,
    moovUdta: [udtaText("©xyz", LOC), udtaText("©mak", "架空カメラ社"), udtaText("©day", "2026-01-02")],
    meta: [["com.apple.quicktime.location.ISO6709", LOC], ["com.apple.quicktime.model", "架空機種"]],
    traks: [trak({ created: 3_850_000_000 }), trak({ handler: "meta", entry: "mebx" })],
    top: [xmpUuid(xmpPacket('<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="架空の編集ソフト"/></rdf:RDF>'))],
  }),
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, bytes] of Object.entries(PC_SAMPLES)) writeFileSync(join(out, name), bytes);
console.log(`wrote ${Object.keys(PC_SAMPLES).length} samples to ${out}`);
