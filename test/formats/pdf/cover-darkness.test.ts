// SPDX-License-Identifier: AGPL-3.0-only
// 見せかけの黒塗り（P6）の黒い四角を、絵にして見分ける。お守りPDF の P6 の見本の黒塗りは、どれも高のまま残ること。
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { inspectAll } from "../../../vendor/omamori/src/inspect/inspect.ts";
import { blackCovers, blackShare, coversToLower, measureCovers, type PdfjsRender } from "../../../src/formats/pdf/cover-darkness.ts";

const lib = async () => (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsRender;
const FIX = new URL("../../../vendor/omamori/fixtures/p6/", import.meta.url);

async function lowered(bytes: Uint8Array) {
  const s = await inspectAll(bytes.slice());
  const covers = blackCovers(s);
  const shares = await measureCovers(await lib(), bytes, covers);
  return { covers, lower: coversToLower(covers, shares), shares };
}

test("黒い点の割合：黒・CMYK の黒に近い色は黒、白・紺・深緑は黒でない", () => {
  const px = (...c: number[][]) => Uint8ClampedArray.from(c.flatMap((x) => [...x, 255]));
  expect(blackShare(px([0, 0, 0], [26, 26, 26], [35, 31, 32]))).toBe(1);
  expect(blackShare(px([255, 255, 255], [26, 26, 128], [0, 90, 40]))).toBe(0);
});

const fixtures = readdirSync(FIX).filter((n) => /^p6-[timr]\d+.*\.pdf$/.test(n));
test.each(fixtures)("お守りPDF の見本 %s：黒い四角の黒塗りは、どれも高のまま", async (name) => {
  const { covers, lower, shares } = await lowered(new Uint8Array(readFileSync(new URL(name, FIX))));
  expect([...lower].map((c) => `${c.page} ${c.title} ${c.detail}`)).toEqual([]);
  // 測れずに素通りしていないこと（注釈でない黒い四角は、どれも測れている）
  expect(shares.every((x) => x !== null)).toBe(true);
  void covers;
}, 60_000);

/** 字を描き、その上に覆いを重ねた PDF。under＝下に画像を敷く */
async function make(draw: (p: ReturnType<PDFDocument["addPage"]>, font: Awaited<ReturnType<PDFDocument["embedFont"]>>) => void) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("Kakuu Taro 090-0000-1234", { x: 40, y: 100, size: 14, font, color: rgb(0, 0, 0) });
  draw(page, font);
  return doc.save();
}

test("ふつうの黒い四角で字を覆ったものは高のまま", async () => {
  const b = await make((p) => p.drawRectangle({ x: 36, y: 95, width: 200, height: 22, color: rgb(0, 0, 0) }));
  const { covers, lower, shares } = await lowered(b);
  expect(covers.length).toBeGreaterThan(0);
  expect(shares[0]!.center).toBeGreaterThan(0.9);
  expect(lower.size).toBe(0);
});

test("細い黒い線（地図の道・表の枠）は確認に下げる", async () => {
  // 地図の小さな字の上を通る、太さ 6 の黒い線
  const b = await make((p, font) => {
    p.drawText("Kakuu-cho 1-2", { x: 40, y: 50, size: 4, font, color: rgb(0, 0, 0) });
    p.drawRectangle({ x: 30, y: 48.5, width: 200, height: 6, color: rgb(0, 0, 0) });
  });
  const { covers, lower } = await lowered(b);
  expect(covers.length).toBeGreaterThan(0);
  expect(lower.size).toBe(covers.length);
});

test("紺の帯は確認に下げる（濃くても黒ではない）", async () => {
  const b = await make((p) => p.drawRectangle({ x: 36, y: 95, width: 200, height: 22, color: rgb(0.1, 0.1, 0.5) }));
  const { covers, lower } = await lowered(b);
  expect(covers.length).toBeGreaterThan(0);
  expect(lower.size).toBe(covers.length);
});

test("スキャン画像の上の黒い四角に、白い字を書いたもの（地図の上の札の形）は確認に下げる", async () => {
  // お守りPDF の見本 i01（スキャン画像の上に黒い四角）の、黒い四角の上に白い字を書き足す
  const src = new Uint8Array(readFileSync(new URL("p6-i01-scan-rect.pdf", FIX)));
  const [cover] = blackCovers(await inspectAll(src.slice()));
  const doc = await PDFDocument.load(src);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const [x0, y0, x1, y1] = cover!.rect!;
  const size = Math.min(16, (y1 - y0) * 0.7);
  doc.getPage(cover!.page! - 1).drawText("SHUHEN CHIZU", { x: x0 + 2, y: y0 + (y1 - y0 - size) / 2 + 1, size, font, color: rgb(1, 1, 1), maxWidth: x1 - x0 - 4 });
  const { covers, lower, shares } = await lowered(await doc.save());
  expect(covers.length).toBeGreaterThan(0);
  expect(shares[0]!.center).toBeLessThan(0.9);
  expect(lower.size).toBe(covers.length);
});

test("PDF の処理：黒い四角は、札（白い字）なら確認、ただの黒い四角なら高で出る", async () => {
  const { createPdfHandler } = await import("../../../src/formats/pdf/index.ts");
  const { nodePdfEngine } = await import("../../helpers/pdf-node-engine.ts");
  const h = createPdfHandler(async () => nodePdfEngine(), undefined, async () => async (b, c) => measureCovers(await lib(), b, c));
  const sev = async (b: Uint8Array) => (await h.inspect(b)).findings.filter((f) => f.title?.startsWith("黒い四角")).map((f) => f.severity);
  const plain = await make((p) => p.drawRectangle({ x: 36, y: 95, width: 200, height: 22, color: rgb(0, 0, 0) }));
  expect(await sev(plain)).toEqual(["high"]);
  const navy = await make((p) => p.drawRectangle({ x: 36, y: 95, width: 200, height: 22, color: rgb(0.1, 0.1, 0.5) }));
  expect(await sev(navy)).toEqual(["check"]);
});


test("塗った字が、ほかの所に出ている：黒い四角なら高、紺の帯なら確認", async () => {
  const { createPdfHandler } = await import("../../../src/formats/pdf/index.ts");
  const { nodePdfEngine } = await import("../../helpers/pdf-node-engine.ts");
  const h = createPdfHandler(async () => nodePdfEngine(), undefined, async () => async (b, c) => measureCovers(await lib(), b, c));
  const sev = async (b: Uint8Array) => (await h.inspect(b)).findings.filter((f) => f.title?.startsWith("黒く塗った所の字が")).map((f) => f.severity);
  // 覆った字と同じ字が、ページのほかの所にも見えている
  const shown = (color: ReturnType<typeof rgb>) => make((p, font) => {
    p.drawRectangle({ x: 36, y: 95, width: 200, height: 22, color });
    p.drawText("Kakuu Taro 090-0000-1234", { x: 40, y: 40, size: 12, font, color: rgb(0, 0, 0) });
  });
  const black = await sev(await shown(rgb(0, 0, 0)));
  expect(black.length).toBeGreaterThan(0);
  expect(black.every((s) => s === "high")).toBe(true);
  const navy = await sev(await shown(rgb(0.1, 0.1, 0.5)));
  expect(navy.length).toBeGreaterThan(0);
  expect(navy.every((s) => s === "check")).toBe(true);
}, 60_000);
