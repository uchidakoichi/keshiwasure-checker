// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { judgeOk } from "../../../src/app/app.ts";
import type { Finding } from "../../../src/common/types.ts";
import { countsBeforeAfter, PDF_KEEPABLE, summaryToFindings } from "../../../src/formats/pdf/adapter.ts";
import { runPdfNode } from "../../helpers/pdf-node-engine.ts";
import type { InspectSummary, Item, RuleResult } from "../../../vendor/omamori/src/inspect/report.ts";

const item = (o: Partial<Item>): Item => ({ pattern: "P6", severity: "high", title: "見出し", why: "理由", detail: "", page: null, rect: null, ...o });
const rule = (o: Partial<RuleResult>): RuleResult => ({ ruleId: "p6-text", ruleVersion: "1", label: "黒塗り", pattern: "P6", status: "ok", items: [], notices: [], ...o });
const summary = (rules: RuleResult[]): InspectSummary => ({ pages: [], pagesUnreadable: false, rules });
const f = (typeId: string, action: Finding["action"] = "remove"): Finding => ({ format: "pdf", typeId, severity: "high", action, where: "" });

test("summaryToFindings: Item を Finding に変える", () => {
  const { findings } = summaryToFindings(summary([rule({ items: [item({ page: 2 })] })]));
  expect(findings).toEqual([expect.objectContaining({ format: "pdf", typeId: "p6-text", severity: "high", action: "remove", where: "2 ページ", title: "見出し", why: "理由" })]);
});

test("summaryToFindings: 場所の無い Item は文書全体", () => {
  expect(summaryToFindings(summary([rule({ items: [item({})] })])).findings[0]!.where).toBe("文書全体");
});

test("summaryToFindings: P13 は review", () => {
  const s = summary([rule({ ruleId: "pii", pattern: "P13", items: [item({ pattern: "P13", severity: "medium" })] })]);
  expect(summaryToFindings(s).findings[0]).toMatchObject({ action: "review", severity: "check" });
});

test("summaryToFindings: 確かめてください（check）の項目は review", () => {
  const s = summary([rule({ ruleId: "barcode-scan", items: [item({ severity: "medium", confidence: "check" })] })]);
  expect(summaryToFindings(s).findings[0]!.action).toBe("review");
});

test("summaryToFindings: high の check も review（整えても消せず、人が直す所）", () => {
  const s = summary([rule({ ruleId: "redacted-text-elsewhere", items: [item({ confidence: "check" })] })]);
  expect(summaryToFindings(s).findings[0]).toMatchObject({ action: "review", severity: "high" });
});

test("summaryToFindings: status error のルールは notChecked に入る", () => {
  const s = summary([rule({ status: "error", message: "調べられませんでした。" })]);
  expect(summaryToFindings(s).notChecked).toEqual([{ typeId: "p6-text", label: "黒塗り", reason: "調べられませんでした。" }]);
});

test("summaryToFindings: skipped_pages を notChecked に入れる", () => {
  const s = summary([rule({ notices: [{ kind: "skipped_pages", message: "省きました", pages: [3] }] })]);
  expect(summaryToFindings(s).notChecked).toEqual([{ typeId: "p6-text", label: "黒塗り", reason: "省きました" }]);
});

test("summaryToFindings: info の知らせは notChecked に入れない", () => {
  const s = summary([rule({ notices: [{ kind: "info", message: "知らせ", pages: [] }] })]);
  expect(summaryToFindings(s).notChecked).toEqual([]);
});

test("countsBeforeAfter: 前 2・後 0 で kept false", () => {
  expect(countsBeforeAfter([f("p6-text"), f("p6-text")], [], new Set(["p6-text"]))).toEqual([{ typeId: "p6-text", before: 2, after: 0, action: "remove", kept: false }]);
});

test("countsBeforeAfter: P13 は review で ok の判定に入らない", () => {
  const counts = countsBeforeAfter([f("p6-text"), f("pii", "review")], [f("pii", "review")], new Set(["p6-text"]));
  expect(counts.find((c) => c.typeId === "pii")).toMatchObject({ action: "review", after: 1 });
  expect(judgeOk(new Set(["p6-text"]), counts)).toBe(true);
});

test("countsBeforeAfter: 印を外した型は kept true", () => {
  expect(countsBeforeAfter([f("p9-attach")], [f("p9-attach")], new Set())[0]).toMatchObject({ kept: true, after: 1 });
});

test("countsBeforeAfter: 整えたあとに新しく現れた型も数える", () => {
  const counts = countsBeforeAfter([f("p6-text")], [f("p7-hidden")], new Set(["p6-text"]));
  expect(counts.find((c) => c.typeId === "p7-hidden")).toMatchObject({ before: 0, after: 1, action: "remove" });
  expect(judgeOk(new Set(["p6-text"]), counts)).toBe(false);
});

test("PDF_KEEPABLE: P8〜P12 だけ", () => {
  expect([...PDF_KEEPABLE].sort()).toEqual(["P10", "P11", "P12", "P8", "P9"]);
});

test("実物の流れ：subtle-sample.pdf を検査 → 整える → 読み直すと、remove の型が 0", async () => {
  const bytes = new Uint8Array(readFileSync(path.resolve(import.meta.dirname, "../../../vendor/omamori/demo/subtle-sample/subtle-sample.pdf")));
  const r = await runPdfNode(bytes, []);
  const before = summaryToFindings(r.before).findings;
  const removeTypes = new Set(before.filter((x) => x.action === "remove").map((x) => x.typeId));
  expect(removeTypes.size).toBeGreaterThan(0);
  const counts = countsBeforeAfter(before, summaryToFindings(r.after).findings, removeTypes);
  expect(counts.filter((c) => c.action === "remove" && c.after > 0)).toEqual([]);
  expect(judgeOk(removeTypes, counts)).toBe(true);
}, 120_000);

test("summaryToFindings: 調べたルール（エラーでないもの）を checked に並べる（見つからなかった種類を画面に出すため）", () => {
  const { checked } = summaryToFindings(summary([
    rule({ ruleId: "p1-info", label: "文書情報", items: [item({})] }),
    rule({ ruleId: "p6-text", label: "黒塗り" }),
    rule({ ruleId: "p9-js", label: "スクリプト", status: "error", message: "読めない" }),
  ]));
  expect(checked).toEqual([{ typeId: "p1-info", label: "文書情報" }, { typeId: "p6-text", label: "黒塗り" }]);
});

// 見せかけの黒塗り（P6）：危ないのは「黒く塗って消したつもりが、下の字が残っている」こと。
// 写真・図形・注釈・白い四角が字に重なっただけのもの（レイアウトの重なり）は「確認」に下げる（2026-12-08 本人が決定。ある自治体の公開 PDF の調査で、高の 1,936 件のうち黒い四角は 215 件だった）。
// お守りPDF の p6Item が作る実際の題で確かめる（お守りPDF の文言が変わったら、ここで気づく）
import { p6Item } from "../../../vendor/omamori/src/inspect/rules.ts";
const rect: [number, number, number, number] = [0, 0, 10, 10];
const p6 = (f: Record<string, unknown>) => summaryToFindings(summary([rule({ items: [p6Item({ pattern: "P6", page: 1, rect, ...f } as never)] })])).findings[0]!;

test("P6：黒い四角の下の字・画像は高のまま", () => {
  expect(p6({ layer: "text", cover: "fill", chars: 3, confidence: "high" }).severity).toBe("high");
  expect(p6({ layer: "image", cover: "fill", tone: "dark", spread: 1, confidence: "high" }).severity).toBe("high");
  expect(p6({ layer: "image", cover: "image", tone: "dark", spread: null, reason: "under_unreadable", confidence: "check" }).severity).toBe("high");
});

test("P6：写真・図形・注釈など黒以外の覆いの下の字は確認に下げる（整える働きはそのまま）", () => {
  for (const cover of ["image", "fill", "annotation"]) {
    const f = p6({ layer: "text", cover, coverTone: "opaque", chars: 3, confidence: "high" });
    expect(f).toMatchObject({ severity: "check", action: "remove" });
  }
});

test("P6：白い四角の下の画像の中身も確認に下げる", () => {
  expect(p6({ layer: "image", cover: "fill", tone: "light", spread: 1, confidence: "high" }).severity).toBe("check");
});
