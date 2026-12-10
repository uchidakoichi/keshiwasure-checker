// SPDX-License-Identifier: AGPL-3.0-only
// PDF のページの字を行にして取り出す（禁止語・庁内パスの形〈C2〉の検査に使う。設計 §5.10）。
// お守りPDF の rules/pii の字の取り出し（pdf-lib で読み、描く命令から字を集め、行にする）を、手を加えずに使う。
// 画面では Worker（lines-worker.ts）で動かす。字は検査にだけ使い、外へは出さない。
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFString, type PDFContext, type PDFObject } from "pdf-lib";
import { buildLines } from "../../../vendor/omamori/rules/pii/lines.ts";
import { extractText, pageContent } from "../../../vendor/omamori/rules/pii/text.ts";
import { loadPdf } from "../../../vendor/omamori/rules/shared/load.ts";

/** お守りPDF の rules/pii の初期値と同じ上限 */
const SETTINGS = { maxOperations: 3_000_000, maxFormDepth: 12, maxGlyphs: 200_000 };
const MAX_PAGES = 3_000;

export type PageTexts = {
  pages: Array<{ page: number; text: string }>;
  /** 本文のほかの字：文書情報（Info）と、ページの注釈の Contents・T・Subj（設計 §5.1・§7 の C2） */
  extra: Array<{ where: string; text: string }>;
  skipped: number[];
  error?: "encrypted" | "unreadable";
};

const str = (ctx: PDFContext, o: PDFObject | undefined): string => {
  const v = o ? ctx.lookup(o) : undefined;
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : "";
};

/** 文書情報の字の値をすべて */
function infoText(ctx: PDFContext): string {
  const info = ctx.lookup(ctx.trailerInfo.Info);
  if (!(info instanceof PDFDict)) return "";
  return info.entries().map(([, v]) => str(ctx, v)).filter(Boolean).join("\n");
}

/** 注釈の字（中身・作った人・題） */
function annotText(ctx: PDFContext, annots: PDFObject | undefined): string {
  const arr = annots ? ctx.lookup(annots) : undefined;
  if (!(arr instanceof PDFArray)) return "";
  const out: string[] = [];
  for (let i = 0; i < Math.min(arr.size(), 10_000); i++) {
    const a = ctx.lookup(arr.get(i));
    if (!(a instanceof PDFDict)) continue;
    for (const k of ["Contents", "T", "Subj"]) { const t = str(ctx, a.get(PDFName.of(k))); if (t) out.push(t); }
  }
  return out.join("\n");
}

export async function pdfPageTexts(bytes: Uint8Array): Promise<PageTexts> {
  const out: PageTexts = { pages: [], extra: [], skipped: [] };
  const loaded = await loadPdf(bytes);
  if (loaded.status !== "ok") return { ...out, error: loaded.code };
  const ctx = loaded.doc.context;
  try {
    const t = infoText(ctx);
    if (t) out.extra.push({ where: "文書情報", text: t });
  } catch {
    // 文書情報が壊れていても、本文は調べる
  }
  let pages;
  try {
    pages = loaded.doc.getPages();
  } catch {
    return { ...out, error: "unreadable" };
  }
  for (let i = 0; i < pages.length; i++) {
    if (i >= MAX_PAGES) { out.skipped.push(i + 1); continue; }
    try {
      const node = pages[i]!.node;
      const res = node.Resources();
      const content = pageContent(ctx, node.get(PDFName.of("Contents")));
      const text = extractText(ctx, content, res instanceof PDFDict ? res : undefined, SETTINGS);
      out.pages.push({ page: i + 1, text: buildLines(text.glyphs).map((l) => l.text).join("\n") });
      const a = annotText(ctx, node.get(PDFName.of("Annots")));
      if (a) out.extra.push({ where: `${i + 1} ページの注釈`, text: a });
    } catch {
      out.skipped.push(i + 1);
    }
  }
  return out;
}
