// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { introOpenAfterAdd } from "../../src/app/intro-view.ts";
import { ja } from "../../src/strings/ja.ts";

test("はじめての方へ：使い方は 3 つの手順（置く → 整える → 保存）", () => {
  expect(ja.intro.steps).toHaveLength(3);
  expect(ja.intro.steps[0]!.title).toContain("置く");
  expect(ja.intro.steps[1]!.title).toContain("整える");
  expect(ja.intro.steps[2]!.title).toContain("保存");
});

test("はじめての方へ：残りやすい情報の例は、どれも調べられる形式のもの", () => {
  const formats = new Set(Object.values(ja.formatName));
  expect(ja.intro.examples.length).toBeGreaterThanOrEqual(5);
  for (const e of ja.intro.examples) for (const f of e.formats) expect(formats).toContain(f);
});

test("はじめての方へ：外へ送らない・元のファイルは変えない・保証ではない、を書く", () => {
  const all = ja.intro.promises.join("");
  expect(all).toContain("外へは送りません");
  expect(all).toContain("元のファイル");
  expect(all).toContain("保証ではありません");
});

test("はじめての方へ：初めのファイルを置いたら畳む。2 回目からは開け閉めをそのままにする", () => {
  expect(introOpenAfterAdd(true, 0, 3)).toBe(false);
  expect(introOpenAfterAdd(true, 2, 3)).toBe(true);
  expect(introOpenAfterAdd(false, 0, 1)).toBe(false);
  // 何も足せなかった（読めなかった）ときは開いたまま
  expect(introOpenAfterAdd(true, 0, 0)).toBe(true);
});

test("はじめての方へ：ファイルを作るときの注意に、印刷で PDF にすること・ドキュメント検査・トリミングを書く", () => {
  const all = ja.intro.prepare.join("");
  expect(all).toContain("Microsoft Print to PDF");
  expect(all).toContain("SkyPDF Pro Driver");
  expect(all).toContain("変更履歴/コメントの印刷");
  expect(all).toContain("ドキュメント検査");
  expect(all).toContain("トリミング部分を削除");
});
