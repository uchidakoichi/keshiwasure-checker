// SPDX-License-Identifier: AGPL-3.0-only
// 埋め込みのない日本語の書体（Type0・CIDFontType0・Adobe-Japan1・UniJIS-UCS2-H）で、架空の文を描いた 1 ページの PDF を作る。
// 字を取り出すには PDF.js に CMap が要る（test/formats/pdf/text.test.ts が使う）。
//   node tools/fixtures/make-cid-pdf.ts [出力先]
import { writeFileSync } from "node:fs";
import { PDFDocument, PDFHexString, PDFName } from "pdf-lib";

export const CID_PDF_TEXT = "庁内限り　架空市総務課";

export async function makeCidPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  doc.setProducer("synthetic");
  doc.setCreator("synthetic");
  const ctx = doc.context;
  const descriptor = ctx.obj({
    Type: "FontDescriptor", FontName: "HeiseiMin-W3", Flags: 6, FontBBox: [-123, -257, 1001, 910],
    ItalicAngle: 0, Ascent: 723, Descent: -241, CapHeight: 709, StemV: 69,
  });
  const cidFont = ctx.obj({
    Type: "Font", Subtype: "CIDFontType0", BaseFont: "HeiseiMin-W3",
    CIDSystemInfo: { Registry: PDFHexString.fromText("Adobe"), Ordering: PDFHexString.fromText("Japan1"), Supplement: 2 },
    FontDescriptor: ctx.register(descriptor), DW: 1000,
  });
  // Registry・Ordering は文字列（ここでは hex 文字列で書く。中身は ASCII）
  const font = ctx.obj({ Type: "Font", Subtype: "Type0", BaseFont: "HeiseiMin-W3-UniJIS-UCS2-H", Encoding: "UniJIS-UCS2-H", DescendantFonts: [ctx.register(cidFont)] });
  const fontRef = ctx.register(font);
  const page = doc.addPage([400, 200]);
  page.node.setFontDictionary(PDFName.of("F1"), fontRef);
  const hex = [...CID_PDF_TEXT].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("").toUpperCase();
  const content = ctx.flateStream(`BT /F1 20 Tf 20 100 Td <${hex}> Tj ET`);
  page.node.set(PDFName.of("Contents"), ctx.register(content));
  return doc.save({ useObjectStreams: false });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] ?? "test/fixtures/pdf/cid-nonembedded.pdf";
  writeFileSync(out, await makeCidPdf());
  console.log(out);
}
