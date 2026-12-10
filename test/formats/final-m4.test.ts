// SPDX-License-Identifier: AGPL-3.0-only
// 第4段の最終の見直しの指摘（長い 1 行・UTF-16・PDF の文書情報と注釈・保存の名前の数え直し）
import { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { expect, test } from "vitest";
import { inspectFile, renameResult, tidyFile } from "../../src/app/app.ts";
import { checkText, DEFAULT_RULES, MAX_CHARS } from "../../src/common/textcheck.ts";
import { pdfPageTexts } from "../../src/formats/pdf/lines-text.ts";
import { decodeText } from "../../src/formats/text/decode.ts";
import { buildExifPayload, buildJpeg } from "../helpers/jpeg-builder.ts";

test("長い 1 行（英字の並び）でも、上限ちょうどの字数を数秒で調べ終える", () => {
  const t0 = Date.now();
  const r = checkText("a".repeat(MAX_CHARS), DEFAULT_RULES);
  expect(Date.now() - t0).toBeLessThan(10_000);
  expect(r.truncated).toBe(false);
}, 60_000);

test("長い 1 行の中の電話も見つけ、区切りの重なりで二重に数えない", () => {
  const phone = "電話 090-3141-5926";
  for (const at of [100, 4090, 4096 * 3 - 5, 20_000]) {
    const line = "x ".repeat(at / 2) + phone + " y".repeat(5000);
    expect(checkText(line, DEFAULT_RULES).hits.filter((h) => h.kind === "C1" && h.sub === "phone")).toHaveLength(1);
  }
});

test("decodeText：BOM 付きの UTF-16LE・UTF-16BE を読む", () => {
  const s = "部外秘 090-3141-5926";
  const le = new Uint8Array([0xff, 0xfe, ...[...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
  const be = new Uint8Array([0xfe, 0xff, ...[...s].flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 0xff])]);
  expect(decodeText(le)).toEqual({ text: s, encoding: "utf-16le" });
  expect(decodeText(be)).toEqual({ text: s, encoding: "utf-16be" });
});

test("TXT：文字コードを読み分けられない（置き換えの字が多い）なら notChecked", async () => {
  const { txtHandler } = await import("../../src/formats/text/index.ts");
  const junk = new Uint8Array(Array.from({ length: 400 }, (_, i) => (i % 2 ? 0x00 : 0x85)));
  const r = await txtHandler.inspect(junk, { rules: DEFAULT_RULES });
  expect(r.notChecked.length).toBeGreaterThan(0);
});

test("PDF：文書情報と注釈の字も取り出す", async () => {
  const doc = await PDFDocument.create();
  doc.setTitle("Saved at C:\\Users\\kakuu");
  const page = doc.addPage([400, 200]);
  page.drawText("hello", { x: 20, y: 100, size: 12, font: await doc.embedFont(StandardFonts.Helvetica) });
  const annot = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Text", Rect: [0, 0, 10, 10], Contents: PDFHexString.fromText("\\\\fileserver\\share\\x"), T: PDFString.of("author") }));
  page.node.set(PDFName.of("Annots"), doc.context.obj([annot]));
  const r = await pdfPageTexts(await doc.save());
  expect(r.extra.find((e) => e.where === "文書情報")?.text).toContain("C:\\Users\\kakuu");
  expect(r.extra.find((e) => e.where === "1 ページの注釈")?.text).toContain("\\\\fileserver\\share");
});

test("renameResult：保存の名前を直すと、F1 の後の数と reviewLeft を数え直す", async () => {
  const s = await inspectFile("部外秘_写真.jpg", buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation: 6 })] }));
  Object.assign(s, await tidyFile(s, true));
  expect(s.result?.reviewLeft).toBe(true);
  renameResult(s, "写真.jpg");
  expect(s.result?.counts.find((c) => c.typeId === "F1")?.after).toBe(0);
  expect(s.result?.reviewLeft).toBe(false);
  renameResult(s, "部外秘.jpg");
  expect(s.result?.reviewLeft).toBe(true);
});
