// SPDX-License-Identifier: AGPL-3.0-only
// 見せかけの黒塗り（P6）の「黒い四角」を、ページを絵にして、本当に黒い四角に見えるかで見分ける（2026-12-08 本人が決定）。
// お守りPDF は、覆いの色が濃ければ、地図の道の線・表の枠線・白い字の見出しの札・QR コードの点なども「黒い四角」として高で出す
// （ある自治体の公開 PDF の調査で、高の黒い四角 215 件のうち黒塗りは 1 件だった）。
// 危ないのは「黒く塗って消したつもりが、下が残っている」ことなので、見た目が黒塗りの形のものだけを高のままにし、ほかは確認に下げる。
// - 覆いの短い辺が MIN_SIDE_PT より短い（線・小さな点）なら確認
// - 覆いの真ん中（縦横それぞれ真ん中の半分）が、色味の無い黒い点でほぼ埋まっていなければ確認（白い字の札・紺や緑の帯・地図の上の形）
// - 覆いの四角の全体が、黒い点でおおむね埋まっていなければ確認（矢印・絵など、四角く塗っていない形）
// - 注釈の覆いは、絵に出ないことがあるので測らない（高のまま）。絵にできなかったときも高のまま（危ない方に倒す）
// 値はどれも自分で決めたもの（公式の根拠は無い。お守りPDF の P6 の見本の黒塗りが、すべて高のまま残ることをテストで確かめた）。
import type { InspectSummary, Item } from "../../../vendor/omamori/src/inspect/report.ts";

/** 覆いの短い辺の下限（ポイント）。これより細いものは、線や点とみる */
export const MIN_SIDE_PT = 8;
/** 黒い点：明るさがこれ以下 */
export const BLACK_LUMA_MAX = 80;
/** 黒い点：色味（RGB の最大と最小の差）がこれ以下（紺・深緑・焦げ茶などの濃い色を黒にしない。CMYK の黒は 4 ほど） */
export const BLACK_CHROMA_MAX = 24;
/** 真ん中の点のうち、黒い点の割合がこれ以上なら、黒塗りの形とみる */
export const BLACK_SHARE_MIN = 0.9;
/** 覆いの四角の全体のうち、黒い点の割合の下限（矢印・帽子の絵など、四角く塗っていない形を外す。楕円の黒塗りは 0.78 ほど） */
export const WHOLE_SHARE_MIN = 0.7;
/** 絵にするページの数の上限（自分で決めた値。重い PDF で待たせないため） */
export const MAX_PAGES = 20;

type Rect = [number, number, number, number];

/** 測る対象：場所があり、注釈で覆ったものでない、高の次の項目
 *  - P6 の「黒い四角」
 *  - 「黒く塗った所の字が、ほかの所に出ている」（redacted-text-elsewhere。箱は塗った所。ある自治体の調査の高 49 件のうち黒塗りは 1 件で、
 *    ほかは見出し・色の帯・写真の上の字だった。2026-12-08 本人が、黒塗りでないものを確認に下げると決定） */
export function blackCovers(s: InspectSummary): Item[] {
  return s.rules.flatMap((r) => r.items).filter((i) =>
    i.severity === "high" && !!i.rect && !!i.page && !i.detail.includes("注釈") &&
    ((i.pattern === "P6" && i.title.startsWith("黒い四角")) || i.title.startsWith("黒く塗った所の字が")));
}

const shortSide = (r: Rect) => Math.min(Math.abs(r[2] - r[0]), Math.abs(r[3] - r[1]));

/** 真ん中の点のうち、黒い点の割合（RGBA の並び） */
export function blackShare(rgba: Uint8ClampedArray): number {
  let black = 0;
  const n = rgba.length / 4;
  for (let p = 0; p < rgba.length; p += 4) {
    const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    if (luma <= BLACK_LUMA_MAX && Math.max(r, g, b) - Math.min(r, g, b) <= BLACK_CHROMA_MAX) black++;
  }
  return n ? black / n : 0;
}

type Viewport = { width: number; height: number; convertToViewportPoint(x: number, y: number): number[] };
type Ctx = { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } };
type Page = { getViewport(o: { scale: number }): Viewport; render(o: Record<string, unknown>): { promise: Promise<void> } };
type Doc = { numPages: number; getPage(n: number): Promise<Page>; canvasFactory: { create(w: number, h: number): { canvas: unknown; context: unknown } } };
export type PdfjsRender = { getDocument(src: Record<string, unknown>): { promise: Promise<Doc>; destroy(): Promise<void> } };

/** 覆いの所の黒い点の割合（center＝真ん中の半分、whole＝覆いの四角の全体） */
export type CoverShare = { center: number; whole: number };

/** 覆いごとの黒い点の割合。測らなかった・測れなかったものは null */
export async function measureCovers(lib: PdfjsRender, bytes: Uint8Array, covers: Item[], scale = 2): Promise<Array<CoverShare | null>> {
  const out: Array<CoverShare | null> = covers.map(() => null);
  const pages = [...new Set(covers.map((c) => c.page!))].slice(0, MAX_PAGES);
  const task = lib.getDocument({
    data: bytes.slice(), isEvalSupported: false, useWorkerFetch: false, useWasm: false, enableXfa: false,
    disableRange: true, disableStream: true, disableAutoFetch: true, stopAtErrors: false, verbosity: 0,
  });
  try {
    const doc = await task.promise;
    for (const pageNo of pages) {
      if (pageNo < 1 || pageNo > doc.numPages) continue;
      try {
        const page = await doc.getPage(pageNo);
        const viewport = page.getViewport({ scale });
        const w = Math.max(1, Math.ceil(viewport.width)), h = Math.max(1, Math.ceil(viewport.height));
        const { canvas, context } = doc.canvasFactory.create(w, h);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        const ctx = context as Ctx;
        covers.forEach((c, k) => {
          if (c.page !== pageNo) return;
          const r = c.rect as Rect;
          // 回ったページでも合うよう、四隅を絵の座標に移して囲む
          const pts = [[r[0], r[1]], [r[0], r[3]], [r[2], r[1]], [r[2], r[3]]].map(([x, y]) => viewport.convertToViewportPoint(x!, y!));
          const xs = pts.map((p) => p[0]!), ys = pts.map((p) => p[1]!);
          const [ax, ay, bx, by] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
          const x0 = Math.min(ax!, bx!), x1 = Math.max(ax!, bx!), y0 = Math.min(ay!, by!), y1 = Math.max(ay!, by!);
          // 真ん中の半分（縦横とも）。少なくとも 1 点
          const cx0 = Math.max(0, Math.floor(x0 + (x1 - x0) / 4)), cy0 = Math.max(0, Math.floor(y0 + (y1 - y0) / 4));
          const cw = Math.max(1, Math.min(w - cx0, Math.round((x1 - x0) / 2))), ch = Math.max(1, Math.min(h - cy0, Math.round((y1 - y0) / 2)));
          if (cx0 >= w || cy0 >= h) return;
          const wx0 = Math.max(0, Math.floor(x0)), wy0 = Math.max(0, Math.floor(y0));
          const ww = Math.max(1, Math.min(w - wx0, Math.round(x1 - x0))), wh = Math.max(1, Math.min(h - wy0, Math.round(y1 - y0)));
          out[k] = { center: blackShare(ctx.getImageData(cx0, cy0, cw, ch).data), whole: blackShare(ctx.getImageData(wx0, wy0, ww, wh).data) };
        });
      } catch {
        // このページは測れなかった（高のまま）
      }
    }
  } catch {
    // 開けなかった（高のまま）
  } finally {
    await task.destroy().catch(() => undefined);
  }
  return out;
}

/** 確認に下げる覆い：細いもの、または絵にして黒塗りの形に見えなかったもの */
export function coversToLower(covers: Item[], shares: Array<CoverShare | null>): Set<Item> {
  const lower = new Set<Item>();
  covers.forEach((c, k) => {
    const s = shares[k];
    if (shortSide(c.rect as Rect) < MIN_SIDE_PT || (s != null && (s.center < BLACK_SHARE_MIN || s.whole < WHOLE_SHARE_MIN))) lower.add(c);
  });
  return lower;
}
