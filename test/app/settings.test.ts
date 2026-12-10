// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { DEFAULT_RULES } from "../../src/common/textcheck.ts";
import { listToLines, linesToList, rulesFromSettings, withRules, MAX_ENTRIES } from "../../src/app/settings.ts";

test("設定に禁止語・パスが無ければ初期値", () => {
  expect(rulesFromSettings(null)).toEqual(DEFAULT_RULES);
  expect(rulesFromSettings({ schemaVersion: 1 })).toEqual(DEFAULT_RULES);
});

test("設定の禁止語・パスを使う（空の一覧も、消したものとして使う）", () => {
  expect(rulesFromSettings({ schemaVersion: 1, words: ["架空案件"], paths: ["\\\\fs01\\"] })).toEqual({ words: ["架空案件"], paths: ["\\\\fs01\\"] });
  expect(rulesFromSettings({ schemaVersion: 1, words: [], paths: [] })).toEqual({ words: [], paths: [] });
});

test("形の違う値は捨てる（字でないもの・空・長すぎるもの・多すぎる分）", () => {
  const r = rulesFromSettings({ words: ["a", 3, "", "  ", "x".repeat(201), ...Array.from({ length: MAX_ENTRIES + 5 }, (_, i) => `w${i}`)], paths: "bad" });
  expect(r.words[0]).toBe("a");
  expect(r.words).toHaveLength(MAX_ENTRIES);
  expect(r.paths).toEqual(DEFAULT_RULES.paths);
});

test("1 行 1 つの文と一覧を行き来する", () => {
  expect(linesToList(" 部外秘 \r\n\n取扱注意\n部外秘\n")).toEqual(["部外秘", "取扱注意"]);
  expect(listToLines(["a", "b"])).toBe("a\nb");
});

test("設定のほかの値を残したまま、禁止語・パスを書き換える", () => {
  expect(withRules({ schemaVersion: 1, other: true }, { words: ["a"], paths: [] })).toEqual({ schemaVersion: 1, other: true, words: ["a"], paths: [] });
});

import { recordPrefsFromSettings, settingsWithMeta, withRecordMeta, HISTORY_ENTRIES, META_LENGTH } from "../../src/app/settings.ts";

test("所属・確認者・公開先：無ければ空", () => {
  expect(recordPrefsFromSettings(null)).toEqual({ last: { dept: "", checker: "", destination: "" }, history: { dept: [], checker: [], destination: [] } });
});

test("所属・確認者・公開先：使った値を前回の値にし、候補の頭に足す（重ねない・古いものから落とす）", () => {
  let s: unknown = { schemaVersion: 1, words: ["a"], paths: [] };
  s = withRecordMeta(s, { dept: "架空課", checker: "架空 太郎", destination: "ホームページ" });
  s = withRecordMeta(s, { dept: "架空課", checker: "架空 花子", destination: "" });
  const p = recordPrefsFromSettings(s);
  expect(p.last).toEqual({ dept: "架空課", checker: "架空 花子", destination: "" });
  expect(p.history).toEqual({ dept: ["架空課"], checker: ["架空 花子", "架空 太郎"], destination: ["ホームページ"] });
  expect((s as Record<string, unknown>).words).toEqual(["a"]); // ほかの設定は残す
  for (let i = 0; i < HISTORY_ENTRIES + 3; i++) s = withRecordMeta(s, { dept: `課${i}`, checker: "", destination: "" });
  expect(recordPrefsFromSettings(s).history.dept).toHaveLength(HISTORY_ENTRIES);
  expect(recordPrefsFromSettings(s).history.dept[0]).toBe(`課${HISTORY_ENTRIES + 2}`);
});

test("所属・確認者・公開先：形の違う値は捨て、改行は空白にし、長すぎるものは切る", () => {
  const p = recordPrefsFromSettings({ record: { dept: 3, checker: "a\r\nb", destination: "x".repeat(META_LENGTH + 5), history: { dept: "bad", checker: [1, "", "c", "c"] } } });
  expect(p.last).toEqual({ dept: "", checker: "a  b", destination: "x".repeat(META_LENGTH) });
  expect(p.history).toEqual({ dept: [], checker: ["c"], destination: [] });
});

test("禁止語を書き換えても、所属などの値は残る", () => {
  const s = withRules(withRecordMeta({ schemaVersion: 1 }, { dept: "架空課", checker: "", destination: "" }), { words: [], paths: [] });
  expect(recordPrefsFromSettings(s).last.dept).toBe("架空課");
});

import { uiPrefsFromSettings, withUiPrefs, MARKABLE_TYPES } from "../../src/app/settings.ts";

test("文字の大きさと初めから印を外す種類：無い・形の違う値は初期値、知らない種類は捨てる", () => {
  expect(uiPrefsFromSettings(null)).toEqual({ fontScale: "normal", unchecked: [] });
  expect(uiPrefsFromSettings({ fontScale: "huge", uncheckedTypes: ["J1", "J1", "p6-text", 3] })).toEqual({ fontScale: "normal", unchecked: ["J1"] });
  expect(uiPrefsFromSettings({ fontScale: "xlarge", uncheckedTypes: "J1" })).toEqual({ fontScale: "xlarge", unchecked: [] });
});

test("文字の大きさなどを書いても、ほかの設定は残る", () => {
  const s = withUiPrefs({ schemaVersion: 1, words: ["a"] }, { fontScale: "large", unchecked: ["V4", "zzz"] });
  expect(s).toEqual({ schemaVersion: 1, words: ["a"], fontScale: "large", uncheckedTypes: ["V4"] });
  expect(MARKABLE_TYPES).not.toContain("C1"); // 確認だけの種類は選べない
});

test("所属などを覚える：設定を読めなかったときは書かない（禁止語とパスの形を初期値で上書きしないため。レビューで見つけた）", () => {
  const meta = { dept: "架空課", checker: "架空 太郎", destination: "ホームページ" };
  const rules = { words: ["架空の禁止語"], paths: [] };
  expect(settingsWithMeta(null, false, rules, meta)).toBeNull();
  expect(settingsWithMeta({ words: ["架空の禁止語"], paths: [] }, false, rules, meta)).toBeNull();
  const s = settingsWithMeta({ schemaVersion: 1, words: ["古い"], paths: [] }, true, rules, meta)!;
  expect(s.words).toEqual(["架空の禁止語"]);
  expect(recordPrefsFromSettings(s).last.dept).toBe("架空課");
});
