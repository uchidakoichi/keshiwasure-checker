// SPDX-License-Identifier: AGPL-3.0-only
// 第2段の全体レビューの指摘（Important 1〜5）を再現するテスト
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import type { Finding } from "../../../src/common/types.ts";
import { countsBeforeAfter } from "../../../src/formats/pdf/adapter.ts";
import type { PdfEngine } from "../../../src/formats/pdf/engine.ts";
import { createPdfHandler } from "../../../src/formats/pdf/index.ts";
import type { InspectSummary, Item, RuleResult } from "../../../vendor/omamori/src/inspect/report.ts";

const PDF = (tag: string) => new TextEncoder().encode(`%PDF-1.7 ${tag}`);
const item = (o: Partial<Item>): Item => ({ pattern: "P6", severity: "high", title: "t", why: "w", detail: "", page: 1, rect: null, ...o });
const rule = (o: Partial<RuleResult>): RuleResult => ({ ruleId: "p6-text", ruleVersion: "1", label: "黒塗り", pattern: "P6", status: "ok", items: [], notices: [], ...o });
const sum = (rules: RuleResult[]): InspectSummary => ({ pages: [], pagesUnreadable: false, rules });
const tick = () => new Promise((r) => setTimeout(r, 5));
const f = (typeId: string, action: Finding["action"] = "remove"): Finding => ({ format: "pdf", typeId, severity: "high", action, where: "" });

/** before：整える前の結果、after：読み直しの結果。呼ばれた順を log に残す */
function fakeEngine(before: InspectSummary, after: InspectSummary, log: string[] = [], notDone: string[] = []): PdfEngine {
  let file = "";
  return {
    startFile() { log.push("start"); },
    async inspect(bytes, isAfter) { file = new TextDecoder().decode(bytes).slice(9); await tick(); log.push(`${isAfter ? "after" : "inspect"}:${file}`); return { kind: "done", summary: isAfter ? after : before }; },
    async sanitize(bytes) { await tick(); log.push(`sanitize:${new TextDecoder().decode(bytes).slice(9)}`); return { kind: "done", bytes, notDone }; },
  };
}

test("Important 1: 整える処理（検査→整える→読み直し）の途中に、ほかのファイルの検査を挟まない", async () => {
  const log: string[] = [];
  const s1 = sum([rule({ items: [item({})] })]);
  const h = [createPdfHandler(async () => fakeEngine(s1, sum([rule({})]), log))];
  const a = await inspectFile("a.pdf", PDF("A"), h);
  log.length = 0;
  await Promise.all([tidyFile(a, true, h), inspectFile("b.pdf", PDF("B"), h)]);
  expect(log).toEqual(["start", "inspect:A", "sanitize:A", "after:A", "start", "inspect:B"]);
});

test("Important 2: 整える型が読み直しで調べられなかったら ok にしない", async () => {
  const before = sum([rule({ items: [item({})] })]);
  const after = sum([rule({ status: "error", message: "調べられませんでした。" })]);
  const h = [createPdfHandler(async () => fakeEngine(before, after))];
  const t = await tidyFile(await inspectFile("a.pdf", PDF("A"), h), true, h);
  expect(t.result?.ok).toBe(false);
});

test("Important 3: 片付けられなかった所（notDone）を結果に載せる", async () => {
  const before = sum([rule({ items: [item({})] })]);
  const h = [createPdfHandler(async () => fakeEngine(before, sum([rule({})]), [], ["隠れた画像を残しました"]))];
  const t = await tidyFile(await inspectFile("a.pdf", PDF("A"), h), true, h);
  expect(t.result?.notDone).toEqual(["隠れた画像を残しました"]);
});

test("Important 4: 整える前は確認だけだった型が読み直しで remove として出たら、kept にしない", () => {
  const counts = countsBeforeAfter([f("p6-text", "review")], [f("p6-text")], new Set());
  expect(counts[0]).toMatchObject({ action: "remove", kept: false, after: 1 });
});

test("Important 5a: 型の中に外せない P の項目があれば、その型は外せない", async () => {
  const before = sum([rule({ ruleId: "p9-attach", pattern: "P9", items: [item({ pattern: "P9" }), item({ pattern: "P6" })] })]);
  const h = [createPdfHandler(async () => fakeEngine(before, sum([])))];
  expect((await inspectFile("a.pdf", PDF("A"), h)).keepableTypes.has("p9-attach")).toBe(false);
});

test("Important 5b: remove の型に混ざった確認の項目が残っても、「残っています」にせず reviewLeft にする", async () => {
  const before = sum([rule({ items: [item({}), item({ confidence: "check" })] })]);
  const after = sum([rule({ items: [item({ confidence: "check" })] })]);
  const h = [createPdfHandler(async () => fakeEngine(before, after))];
  const t = await tidyFile(await inspectFile("a.pdf", PDF("A"), h), true, h);
  expect(t.result?.ok).toBe(true);
  expect(t.result?.reviewLeft).toBe(true);
  expect(t.result?.counts[0]).toMatchObject({ typeId: "p6-text", before: 1, after: 0 });
});
