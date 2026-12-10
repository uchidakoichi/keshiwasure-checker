// SPDX-License-Identifier: AGPL-3.0-only
// 画面と VM（Edge）での確かめ用に、全部の型（Z1〜Z5）を入れた架空の ZIP を local/vm/ に書く（local/ は .gitignore 済み）。
// 中身は第3〜5段の見本（JPEG・PDF・docx・CSV）と、余計なファイル・コメント・付加の欄・Shift_JIS の名前・中の ZIP。
// 使い方：node tools/fixtures/make-zip.ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { buildExifPayload, buildJpeg } from "../../test/helpers/jpeg-builder.ts";
import { sampleDocx } from "../../test/helpers/office-samples.ts";
import { buildZip, extraField, SJIS_NIHONGO_TXT } from "../../test/helpers/zip-builder.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const UTF8 = 0x800;
const gps = buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation: 1 })] });
const pdf = readFileSync(new URL("../../vendor/omamori/fixtures/p1/p1-01-author-name.pdf", import.meta.url));
const ntfs = extraField(0x000a, new Array(32).fill(0));
const unix = extraField(0x7875, [1, 4, 0xe8, 3, 0, 0, 4, 0xe8, 3, 0, 0]);
const inner = buildZip([{ name: "中の写真.jpg", flags: UTF8, data: gps }, { name: "Thumbs.db", data: new Uint8Array(16) }]);

const zip = buildZip([
  { name: "写真/", flags: UTF8, method: 0 },
  { name: "写真/現場.jpg", flags: UTF8, data: gps, extra: new Uint8Array([...ntfs, ...unix]) },
  { name: "写真/Thumbs.db", flags: UTF8, data: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(504).fill(0)]) },
  { name: "desktop.ini", data: enc("[.ShellClassInfo]\r\n") },
  { name: "__MACOSX/._desktop.ini", data: enc("Mac OS X") },
  { name: "報告書.pdf", flags: UTF8, data: pdf },
  { name: "部外秘_案内.docx", flags: UTF8, data: sampleDocx() },
  { name: "名簿.csv", flags: UTF8, data: enc("氏名,電話\r\n架空 太郎,090-0000-1234\r\n") },
  { name: SJIS_NIHONGO_TXT, data: enc("Shift_JIS の名前のファイルです。\r\n") },
  { name: "tool.exe", data: enc("MZ\0\0") },
  { name: "まとめ.zip", flags: UTF8, data: inner },
], "架空の ZIP のコメント");

const dir = new URL("../../local/vm/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("見本_ZIP.zip", dir), zip);
writeFileSync(new URL("zip.zip", dir), zip);
console.log("wrote 見本_ZIP.zip and zip.zip to local/vm/");
