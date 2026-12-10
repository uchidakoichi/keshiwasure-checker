// SPDX-License-Identifier: AGPL-3.0-only
// 画像のメタデータの字・PDF の本文に、共通の検査（C1・C2）をかける
import { deflateSync } from "node:zlib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../src/app/app.ts";
import { createPdfHandler } from "../../src/formats/pdf/index.ts";
import { pdfPageTexts } from "../../src/formats/pdf/lines-text.ts";
import { jpegHandler } from "../../src/formats/jpeg/index.ts";
import { pngHandler } from "../../src/formats/png/index.ts";
import { tiffHandler } from "../../src/formats/tiff/index.ts";
import { HANDLERS } from "../../src/formats/handlers.ts";
import { ascii, buildJpeg, concat, seg } from "../helpers/jpeg-builder.ts";
import { buildPng, chunk, latin1 } from "../helpers/png-builder.ts";
import { buildTiff } from "../helpers/tiff-builder.ts";
import { nodePdfEngine } from "../helpers/pdf-node-engine.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);
const utf16 = (s: string) => new Uint8Array([...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8]).concat([0, 0]));
const all = (t: { items: Array<{ text: string }> }) => t.items.map((i) => i.text).join("\n");

test("JPEG：コメント（COM）・XMP・Exif の字を取り出す", async () => {
  const exif = concat([ascii("Exif\0\0"), buildTiff("II", { entries: [{ tag: 270, value: "Exif description" }, { tag: 40093, value: utf16("XP author"), type: 1 }] })]);
  const b = buildJpeg({ exif: [exif], extra: [seg(0xfe, utf8("電話 090-3141-5926")), seg(0xe1, concat([ascii("http://ns.adobe.com/xap/1.0/\0"), utf8("<x>部外秘</x>")]))] });
  const t = await jpegHandler.texts!(b);
  expect(t.pii).toBe(true);
  const s = all(t);
  for (const w of ["電話 090-3141-5926", "部外秘", "Exif description", "XP author"]) expect(s).toContain(w);
});

test("PNG：tEXt・zTXt（圧縮）・iTXt の字を取り出す", async () => {
  const z = concat([latin1("Comment\0\0"), deflateSync(Buffer.from(utf8("zipped 部外秘")))]);
  const it = concat([latin1("Description\0\0\0\0\0"), utf8("いてきすと 未定稿")]);
  const b = buildPng({ before: [chunk("tEXt", latin1("Author\0Kakuu")), chunk("zTXt", z), chunk("iTXt", it)] });
  const s = all(await pngHandler.texts!(b));
  expect(s).toContain("Kakuu");
  expect(s).toContain("zipped 部外秘");
  expect(s).toContain("未定稿");
});

test("PNG：解くと大きすぎる zTXt は、取り出さずに notChecked", async () => {
  const z = concat([latin1("Comment\0\0"), deflateSync(Buffer.alloc(20_000_000, 0x41))]);
  const t = await pngHandler.texts!(buildPng({ before: [chunk("zTXt", z)] }));
  expect(t.notChecked?.length).toBe(1);
});

test("TIFF：ASCII のタグ・XP 系（UTF-16LE）の字を取り出す", async () => {
  const b = buildTiff("II", { entries: [{ tag: 256, value: 1 }, { tag: 270, value: "保存先 C:\\Users\\kakuu\\a.tif" }, { tag: 40092, value: utf16("部外秘のコメント"), type: 1 }] });
  const s = all(await tiffHandler.texts!(b));
  expect(s).toContain("C:\\Users\\kakuu\\a.tif");
  expect(s).toContain("部外秘のコメント");
});

const pdfWithText = async (text: string) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 200]);
  page.drawText(text, { x: 20, y: 100, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  return doc.save();
};

test("PDF：ページの字を取り出す（お守りPDF の字の取り出し）", async () => {
  const r = await pdfPageTexts(await pdfWithText("Saved at C:\\Users\\kakuu\\doc.pdf"));
  expect(r.pages.map((p) => p.page)).toEqual([1]);
  expect(r.pages[0]!.text).toContain("C:\\Users\\kakuu");
});

test("PDF の処理の texts：本文は C2 だけ（pii: false）", async () => {
  const h = createPdfHandler(async () => nodePdfEngine(), async () => pdfPageTexts);
  const t = await h.texts!(await pdfWithText("Saved at C:\\Users\\kakuu\\doc.pdf"));
  expect(t.pii).toBe(false);
  expect(t.items.map((i) => i.where)).toContain("1 ページ");
});

test("app：JPEG のコメントの電話は C1（確認だけ）、J7 を整えると後 0", async () => {
  const b = buildJpeg({ extra: [seg(0xfe, utf8("電話 090-3141-5926"))] });
  const s = await inspectFile("写真.jpg", b, HANDLERS);
  const c1 = s.findings.filter((f) => f.typeId === "C1");
  expect(c1).toHaveLength(1);
  expect(c1[0]).toMatchObject({ action: "review", preview: "電話 090-3141-5926" });
  const t = await tidyFile(s, true);
  expect(t.result?.counts.find((c) => c.typeId === "C1")).toMatchObject({ before: 1, after: 0, action: "review" });
});

test("PNG：圧縮された字の欄は、解く大きさを合計で数える（欄ごとには上限より小さくても、合計で超えたら止める）", async () => {
  const one = () => chunk("zTXt", concat([latin1("Comment\0\0"), deflateSync(Buffer.alloc(3_000_000, 0x41))]));
  const t = await pngHandler.texts!(buildPng({ before: [one(), one(), one(), one()] }));
  expect(t.items.length).toBeLessThanOrEqual(2);
  expect(t.notChecked?.length).toBe(1);
});

test("PNG：圧縮された字の欄の数にも上限がある", async () => {
  const many = Array.from({ length: 300 }, () => chunk("zTXt", concat([latin1("C\0\0"), deflateSync(Buffer.from("a"))])));
  const t = await pngHandler.texts!(buildPng({ before: many }));
  expect(t.items.length).toBeLessThan(300);
  expect(t.notChecked?.length).toBe(1);
});
