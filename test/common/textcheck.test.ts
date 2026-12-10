// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { checkText, DEFAULT_RULES, MAX_CHARS } from "../../src/common/textcheck.ts";

const kinds = (t: string, rules = DEFAULT_RULES) => checkText(t, rules).hits.map((h) => `${h.kind}:${h.sub}`).sort();

test("C1：電話・メール・氏名（見出しつき）を見つける", () => {
  expect(kinds("連絡先 電話 090-3141-5926")).toContain("C1:phone");
  expect(kinds("メール taro.kakuu@kakuu-mail.jp")).toContain("C1:email");
  expect(kinds("氏名：架空 太郎")).toContain("C1:name");
});

test("C1：pii: false なら調べない", () => {
  expect(checkText("電話 090-3141-5926", DEFAULT_RULES, { pii: false }).hits).toEqual([]);
});

test("C2：初期の禁止語を見つけ、『秘書課』『秘密』は拾わない", () => {
  expect(kinds("この資料は部外秘です")).toEqual(["C2:word"]);
  expect(kinds("【秘】会議資料")).toEqual(["C2:word"]);
  expect(kinds("㊙")).toEqual(["C2:word"]);
  expect(kinds("秘書課の秘密の話")).toEqual([]);
  expect(kinds("取扱注意・内部資料・未定稿・庁内限り")).toEqual(["C2:word", "C2:word", "C2:word", "C2:word"]);
});

test("C2：組み込みのパスの形（UNC・C:\\Users\\・file:）", () => {
  expect(kinds("保存先 \\\\fileserver\\share\\課\\a.xlsx")).toEqual(["C2:path"]);
  expect(kinds("C:\\Users\\kakuu\\Desktop\\a.docx")).toEqual(["C2:path"]);
  expect(kinds("file:///D:/kakuu/a.pdf")).toEqual(["C2:path"]);
  expect(kinds("ふつうの文 C:/ と http://example.jp")).toEqual([]);
});

test("C2：利用者の語とパスは字の並び（大文字小文字を区別しない・正規表現として扱わない）", () => {
  const rules = { words: ["架空プロジェクト"], paths: ["\\\\FS01\\", "(a+)+$"] };
  expect(kinds("架空プロジェクトの件", rules)).toEqual(["C2:word"]);
  expect(kinds("\\\\fs01\\共有", rules)).toEqual(["C2:path", "C2:path"]);
  expect(kinds("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!", rules)).toEqual([]);
  expect(kinds("x(a+)+$y", rules)).toEqual(["C2:path"]);
});

test("見つけた字は、前後を少し付けて伏せずに見せる（禁止語は語そのもの）", () => {
  const h = checkText("電話 090-3141-5926 部外秘", DEFAULT_RULES).hits;
  expect(h.find((x) => x.kind === "C1")!.preview).toBe("電話 090-3141-5926 部外秘");
  expect(h.find((x) => x.kind === "C2")!.preview).toBe("部外秘");
});

test("上限を超える字は、そこまでで止めて truncated", () => {
  const r = checkText("あ".repeat(MAX_CHARS + 10) + "部外秘", DEFAULT_RULES);
  expect(r.truncated).toBe(true);
  expect(r.hits).toEqual([]);
});
