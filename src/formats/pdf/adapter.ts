// SPDX-License-Identifier: AGPL-3.0-only
// お守りPDF の検査結果（InspectSummary）を、このアプリの共通の形（Finding・TypeCount・NotChecked）に変える。
// 型（typeId）はお守りPDF のルールの名前（p6-text など）。同じ P6 でも、整えれば消えるもの（p6-text）と、
// 人が見て確かめるもの（barcode-scan など）があるため、P1〜P13 ではなくルールごとに数える。
import type { Action, Finding, NotChecked, Severity, TypeCount } from "../../common/types.ts";
import type { InspectSummary, Item, NoticeKind } from "../../../vendor/omamori/src/inspect/report.ts";
import type { CheckedType } from "../handler.ts";
import { shownKeepLines } from "../../common/shown.ts";
import { KEEPABLE_PATTERNS } from "../../../vendor/omamori/sanitize/types.ts";

/** 印を外して残せる型のまとまり（お守りPDF の KEEPABLE_PATTERNS） */
export const PDF_KEEPABLE: ReadonlySet<string> = new Set(KEEPABLE_PATTERNS);

/** 調べられなかった所があることを示す知らせ。info・decrypted は知らせるだけ */
const NOT_CHECKED_KINDS: ReadonlySet<NoticeKind> = new Set(["skipped_pages", "partial", "unchecked_images", "no_text"]);

const SEVERITY: Record<Item["severity"], Severity> = { high: "high", medium: "check", low: "info" };

/**
 * 見せかけの黒塗り（P6）のうち、写真・図形・注釈・白い四角が字や画像に重なっただけのもの（黒い四角でないもの）。
 * 危ないのは「黒く塗って消したつもりが、下が残っている」ことなので、これらは「確認」に下げる（2026-12-08 本人が決定）。
 * お守りPDF の Item には覆いの色が入らないため、p6Item が付ける題の頭で見分ける（文言が変わればテストで気づく）
 */
export function isP6Overlap(i: Item): boolean {
  return i.pattern === "P6" && (i.title.startsWith("上に重ねた") || i.title.startsWith("白い四角"));
}

function severityOf(i: Item, lower?: ReadonlySet<Item>): Severity {
  if (i.pattern === "P13") return "check";
  if (lower?.has(i)) return "check"; // 絵にして黒塗りの形に見えなかった黒い四角（cover-darkness.ts）
  if (isP6Overlap(i)) return "check";
  return SEVERITY[i.severity];
}

function actionOf(i: Item): Action {
  if (i.pattern === "P13") return "review"; // 個人情報らしい字は候補だけ。自動では消さない
  // 確かめてください（check）の所は、整えても消えないことがある（ほかの所に出ている字・細い線の記号など）。人が見て直す
  if (i.confidence === "check") return "review";
  return "remove";
}

/** lower＝高から確認に下げる項目（絵にして黒塗りの形に見えなかった黒い四角。cover-darkness.ts） */
export function summaryToFindings(s: InspectSummary, lower?: ReadonlySet<Item>): { findings: Finding[]; notChecked: NotChecked[]; checked: CheckedType[] } {
  const findings: Finding[] = [];
  const notChecked: NotChecked[] = [];
  const checked: CheckedType[] = [];
  for (const r of s.rules) {
    if (r.status !== "error") checked.push({ typeId: r.ruleId, label: r.label });
    if (r.status === "error") notChecked.push({ typeId: r.ruleId, label: r.label, reason: r.message ?? "" });
    for (const n of r.notices) if (NOT_CHECKED_KINDS.has(n.kind)) notChecked.push({ typeId: r.ruleId, label: r.label, reason: n.message });
    for (const i of r.items) {
      const action = actionOf(i);
      findings.push({
        format: "pdf", typeId: r.ruleId, group: i.pattern, label: r.label, title: i.title, why: i.why,
        severity: severityOf(i, lower),
        action, where: i.page ? `${i.page} ページ` : "文書全体",
        // 見つけた字（覆われた字・隠れた字・個人情報らしい字・欄の値など）。伏せずに出す（2026-12-10）
        ...(i.content ? { preview: shownKeepLines(i.content) } : {}),
      });
    }
  }
  return { findings, notChecked, checked };
}

/** 型ごとの「前→後」。整えたあとに新しく現れた型も数える（before 0）。
 * remove の型（どちらかに remove の項目がある型）は、remove の項目だけを数え、混ざった確認の項目は reviewAfter に回す。
 * kept は、整える前に remove の項目があった型を、利用者が印を外したときだけ */
export function countsBeforeAfter(before: Finding[], after: Finding[], removeTypes: Set<string>): TypeCount[] {
  const ids = [...new Set([...before, ...after].map((x) => x.typeId))];
  return ids.map((typeId) => {
    const b = before.filter((x) => x.typeId === typeId);
    const a = after.filter((x) => x.typeId === typeId);
    const isRemove = [...b, ...a].some((x) => x.action === "remove");
    const beforeRemove = b.some((x) => x.action === "remove");
    if (!isRemove) return { typeId, before: b.length, after: a.length, action: [...b, ...a][0]!.action, kept: false };
    const reviewAfter = a.filter((x) => x.action !== "remove").length;
    return {
      typeId,
      before: b.filter((x) => x.action === "remove").length,
      after: a.filter((x) => x.action === "remove").length,
      action: "remove" as const,
      kept: beforeRemove && !removeTypes.has(typeId),
      ...(reviewAfter > 0 ? { reviewAfter } : {}),
    };
  });
}
