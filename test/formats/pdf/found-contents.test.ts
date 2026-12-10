// 前の版にだけある字・画像と、読み上げ用の説明を取り出す（src/formats/pdf/found-contents.ts）
import { expect, test } from "vitest";
import { altTexts, oldVersions, previousEnds } from "../../../src/formats/pdf/found-contents.ts";
import { createPdfHandler } from "../../../src/formats/pdf/index.ts";
import { nodePdfEngine } from "../../helpers/pdf-node-engine.ts";
import { buildJpeg } from "../../helpers/jpeg-builder.ts";

const enc = new TextEncoder();
const cat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const stream = (dict: string, data: Uint8Array) => cat([enc.encode(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, enc.encode("\nendstream")]);

/** objects を書き、xref と trailer を付ける。base があれば、その後ろに足す（追記の保存。ISO 32000-1 7.5.6） */
function revision(base: Uint8Array | null, objects: Array<[number, Uint8Array | string]>, size: number, prev?: number): Uint8Array {
  const parts: Uint8Array[] = base ? [base] : [enc.encode("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
  let at = parts[0]!.length;
  const offs: Array<[number, number]> = [];
  for (const [n, body] of objects) {
    const b = cat([enc.encode(`${n} 0 obj\n`), typeof body === "string" ? enc.encode(body) : body, enc.encode("\nendobj\n")]);
    offs.push([n, at]);
    parts.push(b);
    at += b.length;
  }
  const xrefAt = at;
  let x = "xref\n";
  if (!base) x += "0 1\n0000000000 65535 f \n";
  for (const [n, o] of offs.sort((a, b) => a[0] - b[0])) x += `${n} 1\n${String(o).padStart(10, "0")} 00000 n \n`;
  x += `trailer\n<< /Size ${size} /Root 1 0 R${prev !== undefined ? ` /Prev ${prev}` : ""} >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  parts.push(enc.encode(x));
  return cat(parts);
}

const jpeg = buildJpeg();
const page = (contents: number, image: boolean) =>
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents ${contents} 0 R /Resources << /Font << /F1 5 0 R >>${image ? " /XObject << /Im1 6 0 R >>" : ""} >> >>`;

function twoVersions(): Uint8Array {
  const v1 = revision(null, [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [3, page(4, true)],
    [4, stream("", enc.encode("BT /F1 12 Tf 20 150 Td (Kasou keep line) Tj ET\nBT /F1 12 Tf 20 120 Td (Kasou removed name) Tj ET\nq 16 0 0 16 20 20 cm /Im1 Do Q"))],
    [5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
    [6, stream("/Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", jpeg)],
  ], 7);
  const prev = Number(/startxref\n(\d+)/.exec(new TextDecoder("latin1").decode(v1))![1]);
  return revision(v1, [
    [3, page(7, false)],
    [7, stream("", enc.encode("BT /F1 12 Tf 20 150 Td (Kasou keep line) Tj ET"))],
  ], 8, prev);
}

test("previousEnds：前の版の %%EOF だけを返す", () => {
  const b = twoVersions();
  expect(previousEnds(b).map((x) => x.version)).toEqual([1]);
});

test("oldVersions：前の版にだけある字と、今の版で描いていない画像を返す", async () => {
  const r = await oldVersions(twoVersions());
  expect(r.versions).toBe(1);
  expect(r.lines.map((l) => [l.version, l.where, l.text])).toEqual([[1, "1 ページ", "Kasou removed name"]]);
  expect(r.images).toHaveLength(1);
  expect(r.images[0]).toMatchObject({ version: 1, page: 1, width: 16, height: 16 });
  expect(r.images[0]!.jpeg?.length).toBe(jpeg.length);
});

test("前の版の無い PDF では、何も返さない", async () => {
  const one = revision(null, [
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [3, page(4, false)],
    [4, stream("", enc.encode("BT /F1 12 Tf 20 150 Td (Kasou) Tj ET"))],
    [5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
  ], 6);
  expect(await oldVersions(one)).toMatchObject({ versions: 0, lines: [], images: [] });
});

test("altTexts：構造の /Alt と、ページの中の /ActualText のうち、見えている字に無いものを返す", async () => {
  const b = revision(null, [
    [1, "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 8 0 R >>"],
    [2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [3, page(4, false)],
    [4, stream("", enc.encode("/Span << /ActualText (Kasou actual) >> BDC BT /F1 12 Tf 20 150 Td (Kasou shown) Tj ET EMC"))],
    [5, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"],
    [8, "<< /Type /StructTreeRoot /K [9 0 R] >>"],
    [9, "<< /Type /StructElem /S /Figure /Alt (Kasou alt text) /ActualText (Kasou shown) >>"],
  ], 10);
  const r = await altTexts(b);
  expect(r.map((x) => [x.kind, x.text]).sort()).toEqual([["actual", "Kasou actual"], ["alt", "Kasou alt text"]]);
});

test("PDF の処理：前の版の残り（高）に、前の版にだけある字と画像を付ける", async () => {
  const h = createPdfHandler(async () => nodePdfEngine());
  const r = await h.inspect(twoVersions());
  const p5 = r.findings.find((f) => f.typeId === "p5-revisions" && f.severity === "high");
  expect(p5?.preview).toContain("［1 番目の版・1 ページ］Kasou removed name");
  expect(p5?.images?.[0]?.caption).toBe("1 番目の版・1 ページの画像");
});
