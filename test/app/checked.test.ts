// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { CHECKED_TYPES, notFoundTypes } from "../../src/app/checked.ts";
import type { FileState } from "../../src/app/app.ts";
import type { Finding, Format } from "../../src/common/types.ts";
import { ja } from "../../src/strings/ja.ts";

const st = (format: Format, o: Partial<FileState> = {}): FileState =>
  ({ name: "a", format, sha256: "", findings: [], notChecked: [], removeTypes: new Set(), keepableTypes: new Set(), rules: undefined as never, checkedAt: 0, ...o }) as FileState;
const f = (typeId: string): Finding => ({ format: "jpeg", typeId, severity: "high", action: "remove", where: "" });

test("見つからなかった種類：調べた種類から、見つかった種類と調べられなかった種類を除く", () => {
  const s = st("jpeg", { findings: [f("J1")], notChecked: [{ typeId: "C2", label: "禁止語・庁内パスの形", reason: "" }] });
  const ids = notFoundTypes(s).map((x) => x.typeId);
  expect(ids).toContain("J2");
  expect(ids).toContain("F1");
  expect(ids).not.toContain("J1");
  expect(ids).not.toContain("C2");
  expect(notFoundTypes(s).find((x) => x.typeId === "J2")!.label).toBe(ja.types.J2!.name);
});

test("見つからなかった種類：PDF はお守りPDF が調べたルールの名前を使う", () => {
  const s = st("pdf", { checked: [{ typeId: "p1-info", label: "文書情報" }, { typeId: "p6-text", label: "黒塗り" }], findings: [{ ...f("p6-text"), format: "pdf" }] });
  expect(notFoundTypes(s)).toEqual(expect.arrayContaining([{ typeId: "p1-info", label: "文書情報" }, { typeId: "F1", label: ja.types.F1!.name }]));
  expect(notFoundTypes(s).map((x) => x.typeId)).not.toContain("p6-text");
});

test("見つからなかった種類：読めなかったファイルや形式の分からないファイルには出さない", () => {
  expect(notFoundTypes(st("jpeg", { error: "unreadable" }))).toEqual([]);
  expect(notFoundTypes(st(undefined as never))).toEqual([]);
});

test("形式ごとの種類は、どれも名前がある（PDF のルールを除く）", () => {
  for (const ids of Object.values(CHECKED_TYPES)) for (const id of ids) expect(ja.types[id]?.name, id).toBeTruthy();
});

test("重さの目盛り：高 3・確かめる 2・情報 1 の 3 段階。どれにも短い説明がある", () => {
  expect((["high", "check", "info"] as const).map((k) => ja.severityScale[k].level)).toEqual([3, 2, 1]);
  for (const k of ["high", "check", "info"] as const) expect(ja.severityScale[k].desc.length).toBeGreaterThan(0);
  expect(ja.severityScale.aria("高", 3)).toBe("重さ 高（3 段階のうち 3）");
});
