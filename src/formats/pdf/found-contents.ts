// SPDX-License-Identifier: AGPL-3.0-only
// PDF の中に残っている字・画像を、画面に出すために取り出す（2026-12-10）。お守りPDF の検査部品は「何が残っているか」を
// 返すが、前の版の中身と、読み上げ用の説明の中身は返さないため、ここで取り出す（vendor は書き換えない。patches/README.md）。
//
// - 前の版（修正する前の版）：PDF の「追記の保存」（ISO 32000-1 の 7.5.6 Incremental Updates）は、直した所をファイルの
//   後ろに足すだけで、前の中身はファイルの中に残る。%%EOF までで切ると前の版になる。前の版のページの字のうち、今の版に
//   無い行と、前の版のページに描いていた画像のうち、今の版で描いていない画像を返す。
// - 読み上げ用の説明・代わりの字・しおりの題：構造（/StructTreeRoot）の /Alt・/ActualText・/E、ページの中の /ActualText、
//   しおりの /Title のうち、ページに見えている字に無いもの。
// 字・画像は画面の中だけで使う。記録・ログには入れない（src/app/record.ts）。画面では Worker（lines-worker.ts）で動かす。
import { PDFDict, PDFName, PDFRawStream, PDFStream, type PDFContext, type PDFObject } from "pdf-lib";
import { operations, type Tok } from "../../../vendor/omamori/rules/shared/content-lexer.ts";
import { arrayItems, catalogOf, dictOf, lookup, N, openPdf, streamData, textOf, visibleText } from "../../../vendor/omamori/rules/common/index.ts";
import { decodeTextBytes } from "../../../vendor/omamori/rules/p1-info/index.ts";
import { pdfPageTexts } from "./lines-text.ts";

/** 自分で決めた上限（画面を重くしないため） */
export const FOUND_LIMITS = { versions: 5, lines: 300, images: 12, imagePixels: 4_000_000, imageBytes: 32 * 1024 * 1024, depth: 8, outlines: 5_000, struct: 50_000, texts: 300 };

/** jpeg＝そのまま画像として出せるバイト列。rgba＝画素（幅×高さ×4） */
export type FoundImage = { version: number; page: number; width: number; height: number; jpeg?: Uint8Array; rgba?: Uint8ClampedArray };

export type OldVersions = {
  /** 前の版の数（%%EOF で数える。最後の版＝今の版は除く） */
  versions: number;
  /** 前の版にだけある字（行）。version は 1 がいちばん古い版 */
  lines: Array<{ version: number; where: string; text: string }>;
  images: FoundImage[];
  /** 前の版にだけあるが、ここでは絵にできなかった画像の数（形が特殊・大きすぎる・上限を超えた） */
  imagesNotShown: number;
  /** 前の版を読めなかった数 */
  unreadable: number;
};

const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
const latin1 = new TextDecoder("latin1");

/** %%EOF の終わりの位置（最後の 1 つ＝今の版は除く）。新しい版から FOUND_LIMITS.versions 個まで */
export function previousEnds(bytes: Uint8Array): Array<{ version: number; end: number }> {
  const text = latin1.decode(bytes);
  const ends: number[] = [];
  for (const m of text.matchAll(/%%EOF/g)) ends.push(m.index! + 5);
  // 最後の %%EOF のあとに改行などしか無ければ、それが今の版
  const last = ends.length && bytes.length - ends[ends.length - 1]! < 64 ? ends.length - 1 : ends.length;
  return ends.slice(0, last).map((end, i) => ({ version: i + 1, end })).slice(-FOUND_LIMITS.versions);
}

/** ページの字（文書情報・注釈の字を含む）を、行の集まりと、つないだ字にする */
async function textsOf(bytes: Uint8Array): Promise<{ lines: Array<{ where: string; text: string }>; all: string } | null> {
  const r = await pdfPageTexts(bytes);
  if (r.error) return null;
  const lines: Array<{ where: string; text: string }> = [];
  for (const p of r.pages) for (const t of p.text.split("\n")) if (t.trim()) lines.push({ where: `${p.page} ページ`, text: t.trim() });
  for (const x of r.extra) for (const t of x.text.split("\n")) if (t.trim()) lines.push({ where: x.where, text: t.trim() });
  return { lines, all: norm(lines.map((l) => l.text).join("")) };
}

// ---------------------------------------------------------------- 画像

type ImageRef = { page: number; stream: PDFStream; key: string };

/** 中身の指紋（大きさと、ところどころのバイト。同じ画像を見分けるだけなので、速さを優先する） */
function keyOf(s: PDFStream): string {
  const raw = s instanceof PDFRawStream ? s.contents : s.getContents();
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(raw.length / 4096));
  for (let i = 0; i < raw.length; i += step) h = Math.imul(h ^ raw[i]!, 0x01000193) >>> 0;
  return `${raw.length}:${h.toString(16)}`;
}

/** ページに描く画像（部品の中もたどる） */
function pageImages(ctx: PDFContext, pages: Array<{ node: PDFDict }>): ImageRef[] {
  const out: ImageRef[] = [];
  const seen = new Set<PDFObject>();
  const walk = (res: PDFDict | undefined, page: number, depth: number) => {
    const xo = dictOf(ctx, res?.get(N("XObject")));
    if (!xo || depth > FOUND_LIMITS.depth) return;
    for (const [, ref] of xo.entries()) {
      const s = lookup(ctx, ref);
      if (!(s instanceof PDFStream) || seen.has(s)) continue;
      seen.add(s);
      const sub = s.dict.get(N("Subtype"));
      if (sub === N("Image")) out.push({ page, stream: s, key: keyOf(s) });
      else if (sub === N("Form")) walk(dictOf(ctx, s.dict.get(N("Resources"))), page, depth + 1);
    }
  };
  pages.forEach((p, i) => walk(dictOf(ctx, p.node.get(N("Resources"))), i + 1, 0));
  return out;
}

const filtersOf = (ctx: PDFContext, s: PDFStream): string[] => {
  const f = lookup(ctx, s.dict.get(N("Filter")));
  if (f instanceof PDFName) return [f.decodeText()];
  return arrayItems(ctx, f).map((x) => lookup(ctx, x)).filter((x): x is PDFName => x instanceof PDFName).map((x) => x.decodeText());
};

/** 色の成分の数（DeviceGray 1・DeviceRGB 3・ICCBased の /N）。分からなければ null */
function components(ctx: PDFContext, cs: PDFObject | undefined): number | null {
  const v = lookup(ctx, cs);
  if (v instanceof PDFName) return v === N("DeviceGray") || v === N("G") ? 1 : v === N("DeviceRGB") || v === N("RGB") ? 3 : null;
  const arr = arrayItems(ctx, v);
  if (arr.length === 2 && lookup(ctx, arr[0]) === N("ICCBased")) {
    const st = lookup(ctx, arr[1]);
    const n = st instanceof PDFStream ? lookup(ctx, st.dict.get(N("N"))) : undefined;
    const k = n && "asNumber" in n ? (n as unknown as { asNumber(): number }).asNumber() : null;
    return k === 1 || k === 3 ? k : null;
  }
  return null;
}

const num = (ctx: PDFContext, o: PDFObject | undefined): number | null => {
  const v = lookup(ctx, o);
  return v && "asNumber" in v ? (v as unknown as { asNumber(): number }).asNumber() : null;
};

/** 画面に出せる形にする。出せなければ null */
export function toShowable(ctx: PDFContext, s: PDFStream): Omit<FoundImage, "version" | "page"> | null {
  const w = num(ctx, s.dict.get(N("Width"))), h = num(ctx, s.dict.get(N("Height")));
  if (!w || !h || w * h > FOUND_LIMITS.imagePixels) return null;
  const f = filtersOf(ctx, s);
  const raw = s instanceof PDFRawStream ? s.contents : s.getContents();
  if (f.length === 1 && (f[0] === "DCTDecode" || f[0] === "DCT")) return { width: w, height: h, jpeg: raw.slice() };
  if (f.some((x) => !["FlateDecode", "Fl"].includes(x))) return null;
  if (lookup(ctx, s.dict.get(N("DecodeParms")))) return null; // 予測子つきなどは、ここでは解かない
  if (num(ctx, s.dict.get(N("BitsPerComponent"))) !== 8 || s.dict.get(N("ImageMask"))) return null;
  const n = components(ctx, s.dict.get(N("ColorSpace")));
  if (!n) return null;
  const data = streamData(s, FOUND_LIMITS.imageBytes);
  if (!data || data.length < w * h * n) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const r = data[i * n]!, g = n === 3 ? data[i * n + 1]! : r, b = n === 3 ? data[i * n + 2]! : r;
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
  }
  return { width: w, height: h, rgba };
}

/** 前の版にだけある字と画像 */
export async function oldVersions(bytes: Uint8Array): Promise<OldVersions> {
  const out: OldVersions = { versions: 0, lines: [], images: [], imagesNotShown: 0, unreadable: 0 };
  const ends = previousEnds(bytes);
  out.versions = ends.length;
  if (!ends.length) return out;
  const cur = await textsOf(bytes);
  const opened = await openPdf(bytes);
  const curKeys = new Set<string>();
  if (opened.ok) {
    try { for (const i of pageImages(opened.ctx, opened.doc.getPages())) curKeys.add(i.key); } catch { /* 今の版の画像を読めなければ、画像は比べない */ }
  }
  const seenLines = new Set<string>();
  const seenImages = new Set<string>();
  for (const { version, end } of [...ends].reverse()) {
    const part = bytes.subarray(0, end);
    const old = await textsOf(part).catch(() => null);
    if (!old) { out.unreadable++; continue; }
    if (cur) {
      for (const l of old.lines) {
        const k = norm(l.text);
        if ([...k].length < 2 || seenLines.has(k) || cur.all.includes(k)) continue;
        seenLines.add(k);
        if (out.lines.length < FOUND_LIMITS.lines) out.lines.push({ version, ...l });
      }
    }
    if (!opened.ok) continue;
    const o = await openPdf(part);
    if (!o.ok) continue;
    let imgs: ImageRef[] = [];
    try { imgs = pageImages(o.ctx, o.doc.getPages()); } catch { continue; }
    for (const i of imgs) {
      if (curKeys.has(i.key) || seenImages.has(i.key)) continue;
      seenImages.add(i.key);
      const shown = out.images.length < FOUND_LIMITS.images ? (() => { try { return toShowable(o.ctx, i.stream); } catch { return null; } })() : null;
      if (shown) out.images.push({ version, page: i.page, ...shown });
      else out.imagesNotShown++;
    }
  }
  out.lines.sort((a, b) => a.version - b.version);
  return out;
}

// ---------------------------------------------------------------- 読み上げ用の説明・代わりの字・しおりの題

export type AltTexts = Array<{ kind: "alt" | "actual" | "outline"; where: string; text: string }>;

const tokText = (t: Tok | undefined): string | null => (t?.t === "str" ? decodeTextBytes(t.v).text : null);

/** ページに見えている字に無いものだけを返す */
export async function altTexts(bytes: Uint8Array): Promise<AltTexts> {
  const out: AltTexts = [];
  const opened = await openPdf(bytes);
  if (!opened.ok) return out;
  const { ctx, doc } = opened;
  const body = (await textsOf(bytes))?.all ?? "";
  const push = (kind: AltTexts[number]["kind"], where: string, t: string | null) => {
    const v = visibleText(t ?? "").trim();
    if (!v || out.length >= FOUND_LIMITS.texts) return;
    const k = norm(v);
    if (!k || body.includes(k) || out.some((x) => norm(x.text) === k)) return;
    out.push({ kind, where, text: v });
  };
  // しおり
  const outlines = dictOf(ctx, catalogOf(ctx)?.get(N("Outlines")));
  if (outlines) {
    const visited = new Set<PDFObject>();
    const stack: Array<{ obj: PDFObject | undefined; depth: number }> = [{ obj: outlines.get(N("First")), depth: 0 }];
    while (stack.length && visited.size < FOUND_LIMITS.outlines) {
      const { obj, depth } = stack.pop()!;
      let cur = obj;
      while (cur && visited.size < FOUND_LIMITS.outlines) {
        const d = dictOf(ctx, cur);
        if (!d || visited.has(d)) break;
        visited.add(d);
        push("outline", "しおり", textOf(ctx, d.get(N("Title"))));
        if (depth < FOUND_LIMITS.depth) stack.push({ obj: d.get(N("First")), depth: depth + 1 });
        cur = d.get(N("Next"));
      }
    }
  }
  // 構造の説明
  const root = dictOf(ctx, catalogOf(ctx)?.get(N("StructTreeRoot")));
  if (root) {
    const visited = new Set<PDFObject>();
    const stack: Array<{ obj: PDFObject | undefined; depth: number }> = [{ obj: root.get(N("K")), depth: 0 }];
    while (stack.length && visited.size < FOUND_LIMITS.struct) {
      const { obj, depth } = stack.pop()!;
      const v = lookup(ctx, obj);
      if (!v || visited.has(v) || depth > 64) continue;
      visited.add(v);
      if (v instanceof PDFDict) {
        for (const key of ["Alt", "ActualText", "E"]) push(key === "Alt" ? "alt" : "actual", "文書の構造", textOf(ctx, v.get(N(key))));
        stack.push({ obj: v.get(N("K")), depth: depth + 1 });
      } else for (const k of arrayItems(ctx, v)) stack.push({ obj: k, depth: depth + 1 });
    }
  }
  // ページの中のマーク付きの中身（BDC の辞書の /ActualText・/Alt・/E）
  let pages: Array<{ node: PDFDict }> = [];
  try { pages = doc.getPages(); } catch { pages = []; }
  pages.forEach((p, i) => {
    const contents = lookup(ctx, p.node.get(N("Contents")));
    const streams = contents instanceof PDFStream ? [contents] : arrayItems(ctx, contents).map((c) => lookup(ctx, c)).filter((c): c is PDFStream => c instanceof PDFStream);
    for (const s of streams) {
      const data = streamData(s, 32 * 1024 * 1024);
      if (!data) continue;
      try {
        let n = 0;
        for (const op of operations(data)) {
          if (++n > 3_000_000) break;
          if (op.op !== "BDC") continue;
          const d = op.args[1];
          if (d?.t !== "dict") continue;
          for (const key of ["ActualText", "Alt", "E"]) push(key === "Alt" ? "alt" : "actual", `${i + 1} ページ`, tokText(d.v.get(key)));
        }
      } catch { /* 読めない中身は飛ばす */ }
    }
  });
  return out;
}
