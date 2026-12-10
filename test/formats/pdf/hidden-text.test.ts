// SPDX-License-Identifier: AGPL-3.0-only
// 隠れたテキスト（P7）の高のうち、消し忘れらしいものだけを高に残す（2026-12-08 本人が決定）。
// 高に残す：ページの外・切り取られた字で、同じ字が文書のほかの所に出ていないもの／黒い塗りの上の黒い字。ほかは確認。
import { expect, test } from "vitest";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import type { Item } from "../../../vendor/omamori/src/inspect/report.ts";
import { hiddenItems, hiddenToLower } from "../../../src/formats/pdf/hidden-text.ts";
import { measureCovers, type PdfjsRender } from "../../../src/formats/pdf/cover-darkness.ts";
import { pdfPageTexts } from "../../../src/formats/pdf/lines-text.ts";

const item = (reason: string, content?: string): Item => ({
  pattern: "P7", severity: "high", title: "見えない字が残っています", why: "", detail: `${reason}／5字`, page: 1, rect: [0, 0, 50, 10], ...(content ? { content } : {}),
}) as Item;

test("ページの外・切り取られた字：ほかの所に出ていなければ高、出ていれば確認", () => {
  const off = item("ページの見える範囲の外にある字", "下書きの記事");
  const clip = item("切り取られて見えない字", "見出し　の字");
  // 文書の字（隠れた字そのものも含む）。下書きは 1 回だけ、見出しは 2 回出る
  const lower = hiddenToLower([off, clip], new Map(), "表紙下書きの記事本文見出しの字見出しの字");
  expect(lower.has(off)).toBe(false);
  expect(lower.has(clip)).toBe(true);
});

test("ページの外・切り取られた字：中身や文書の字が分からなければ高のまま", () => {
  const a = item("ページの見える範囲の外にある字");
  const b = item("切り取られて見えない字", "見出しの字");
  const lower = hiddenToLower([a, b], new Map(), null);
  expect(lower.size).toBe(0);
});

test("背景と同じ色の字：黒い塗りの上なら高、白い地の上なら確認、測れなければ高", () => {
  const onBlack = item("背景と同じ色の字", "名前");
  const onWhite = item("背景と同じ色の字", "見出し");
  const unknown = item("背景と同じ色の字", "表の字");
  const shares = new Map([[onBlack, { center: 1, whole: 1 }], [onWhite, { center: 0, whole: 0 }], [unknown, null]]);
  const lower = hiddenToLower([onBlack, onWhite, unknown], shares, "");
  expect([...lower]).toEqual([onWhite]);
});

test("透明・小さすぎ・表示しない層などは確認", () => {
  const xs = ["透明で見えない字", "小さすぎて見えない字", "表示しない設定の層にある字", "画像と同じ色の字", "横につぶれて見えない字"].map((r) => item(r, "飾りの字"));
  expect(hiddenToLower(xs, new Map(), "").size).toBe(xs.length);
});

test("対象は P7 の高の「見えない字が残っています」だけ", () => {
  const a = item("ページの見える範囲の外にある字", "x");
  const b = { ...item("透明で見えない字", "y"), severity: "medium" } as Item;
  const c = { ...item("x", "z"), title: "見た目と、コピーで取り出される字が違います" } as Item;
  const s = { rules: [{ items: [a, b, c] }] } as never;
  expect(hiddenItems(s)).toEqual([a]);
});

// --- 画面と同じ流れ（検査 → 測る → 文書の字） ---
const lib = async () => (await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsRender;
async function handler() {
  const { createPdfHandler } = await import("../../../src/formats/pdf/index.ts");
  const { nodePdfEngine } = await import("../../helpers/pdf-node-engine.ts");
  return createPdfHandler(async () => nodePdfEngine(), async () => pdfPageTexts, async () => async (b, c) => measureCovers(await lib(), b, c));
}
async function pdf(draw: (p: ReturnType<PDFDocument["addPage"]>, font: Awaited<ReturnType<PDFDocument["embedFont"]>>) => void) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("Kakuu shi no oshirase", { x: 20, y: 170, size: 12, font });
  draw(page, font);
  return doc.save();
}
const hiddenSev = async (b: Uint8Array) =>
  (await (await handler()).inspect(b)).findings.filter((f) => f.title === "見えない字が残っています").map((f) => f.severity);

test("PDF の処理：ページの外の、ほかに無い字は高", async () => {
  const b = await pdf((p, font) => p.drawText("Draft memo about Kakuu Taro", { x: 400, y: 100, size: 12, font }));
  expect(await hiddenSev(b)).toEqual(["high"]);
}, 60_000);

test("PDF の処理：ページの外の字でも、同じ字が見える所にあれば確認", async () => {
  const b = await pdf((p, font) => {
    p.drawText("Draft memo about Kakuu Taro", { x: 20, y: 60, size: 12, font });
    p.drawText("Draft memo about Kakuu Taro", { x: 400, y: 100, size: 12, font });
  });
  expect(await hiddenSev(b)).toEqual(["check"]);
}, 60_000);

test("PDF の処理：白い地の上の白い字は確認、黒い塗りの上の黒い字は高", async () => {
  const white = await pdf((p, font) => p.drawText("Kakuu Taro 090-0000-1234", { x: 20, y: 60, size: 12, font, color: rgb(1, 1, 1) }));
  expect(await hiddenSev(white)).toEqual(["check"]);
  const black = await pdf((p, font) => {
    p.drawRectangle({ x: 16, y: 55, width: 200, height: 20, color: rgb(0, 0, 0) });
    p.drawText("Kakuu Taro 090-0000-1234", { x: 20, y: 60, size: 12, font, color: rgb(0, 0, 0) });
  });
  expect((await hiddenSev(black)).every((s) => s === "high")).toBe(true);
  expect((await hiddenSev(black)).length).toBeGreaterThan(0);
}, 60_000);
