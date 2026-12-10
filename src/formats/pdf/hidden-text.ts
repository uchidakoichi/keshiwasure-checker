// SPDX-License-Identifier: AGPL-3.0-only
// 隠れたテキスト（P7）の高のうち、消し忘れらしいものだけを高に残す（2026-12-08 本人が決定）。
// ある自治体の公開 PDF の調査（高の 1,967 件から 160 件）で、隠れた字の多くは、見える所と同じ見出し・表の字や、飾りの字だった。
// 危ないのは「消したつもりが消えていない」ことなので、次だけを高に残し、ほかは確認に下げる。
// - ページの外の字・切り取られて見えない字（外へ動かした・枠を縮めて隠した字）で、同じ字が文書のほかの所に出ていないもの
// - 背景と同じ色の字のうち、黒い塗りの上の黒い字（黒塗りのつもりで、字の色も黒にしたもの）
// 中身・文書の字・塗りの色が分からないときは、高のまま（危ない方に倒す）。
import type { InspectSummary, Item } from "../../../vendor/omamori/src/inspect/report.ts";
import { BLACK_SHARE_MIN, type CoverShare } from "./cover-darkness.ts";

/** ほかの所に出ていなければ高に残す理由（お守りPDF の P7 の detail の頭） */
export const KEEP_IF_UNIQUE = ["ページの見える範囲の外にある字", "切り取られて見えない字"];
/** 塗りの上かを測る理由 */
export const SAME_COLOR = "背景と同じ色の字";

/** 対象：P7 の高の「見えない字が残っています」 */
export function hiddenItems(s: InspectSummary): Item[] {
  return s.rules.flatMap((r) => r.items).filter((i) => i.pattern === "P7" && i.severity === "high" && i.title === "見えない字が残っています");
}

export const reasonOf = (i: Item) => i.detail.split("／")[0] ?? "";
export const needsText = (i: Item) => KEEP_IF_UNIQUE.includes(reasonOf(i));
export const needsShare = (i: Item) => reasonOf(i) === SAME_COLOR && !!i.rect && !!i.page;

const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

/** 確認に下げる項目。docText＝文書の字（隠れた字も含む。取り出せなければ null） */
export function hiddenToLower(items: Item[], shares: ReadonlyMap<Item, CoverShare | null>, docText: string | null): Set<Item> {
  const lower = new Set<Item>();
  const all = docText == null ? null : norm(docText);
  for (const i of items) {
    if (needsText(i)) {
      const t = norm(i.content ?? "");
      // 隠れた字そのものも文書の字に入っているので、2 回以上出ていれば、ほかの所にも出ている
      if (all != null && t.length >= 2 && count(all, t) >= 2) lower.add(i);
    } else if (reasonOf(i) === SAME_COLOR) {
      const s = shares.get(i);
      if (s != null && s.center < BLACK_SHARE_MIN) lower.add(i);
    } else {
      lower.add(i);
    }
  }
  return lower;
}
