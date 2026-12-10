// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { edgeVersion, envRows, type EnvFacts } from "../../src/app/about-view.ts";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 Edg/149.0.3000.1";
const base: EnvFacts = { appVersion: "0.9.0", serverVersion: "0.9.0", userAgent: UA, settingsWritable: true, pdfParts: true, folderPicker: true, savePicker: true };

test("Edge の版を読む", () => {
  expect(edgeVersion(UA)).toBe(149);
  expect(edgeVersion("Mozilla/5.0 Chrome/149.0.0.0 Safari/537.36")).toBeNull();
});

test("環境チェック：全部そろえば全部 ok", () => {
  expect(envRows(base).every((r) => r.ok)).toBe(true);
});

test("環境チェック：起動役が無い・版が違う・古い Edge・設定を書けない・部品が無い・フォルダを選べない", () => {
  const ng = (f: Partial<EnvFacts>) => envRows({ ...base, ...f }).filter((r) => !r.ok).map((r) => r.text);
  expect(ng({ serverVersion: null })).toEqual([expect.stringContaining("つながりません")]);
  expect(ng({ serverVersion: "0.8.0" })).toEqual([expect.stringContaining("0.8.0")]);
  expect(ng({ userAgent: UA.replace("Edg/149", "Edg/140") })).toEqual([expect.stringContaining("Edge 140")]);
  expect(ng({ userAgent: "Mozilla/5.0 Chrome/149" })).toEqual([expect.stringContaining("Edge ではありません")]);
  expect(ng({ settingsWritable: false })).toEqual([expect.stringContaining("書けません")]);
  expect(ng({ settingsWritable: undefined })).toEqual([expect.stringContaining("調べていません")]);
  expect(ng({ pdfParts: false })).toEqual([expect.stringContaining("読み込めませんでした")]);
  expect(ng({ folderPicker: false })).toEqual([expect.stringContaining("使えません")]);
});

test("説明書の見出しの版は、アプリの版と同じ", async () => {
  const { readFileSync } = await import("node:fs");
  const v = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
  expect(readFileSync(new URL("../../docs/manual.md", import.meta.url), "utf8").split("\n")[0]).toBe(`# 使い方（版 ${v}）`);
});
