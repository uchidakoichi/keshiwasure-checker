// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { DEFAULT_RULES, MAX_CHARS } from "../../../src/common/textcheck.ts";
import { parseCsv } from "../../../src/formats/text/csv.ts";
import { decodeText } from "../../../src/formats/text/decode.ts";
import { csvHandler, txtHandler } from "../../../src/formats/text/index.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const BOM = new Uint8Array([0xef, 0xbb, 0xbf]);
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
/** 「氏名,電話,部外秘」の Shift_JIS */
const SJIS = new Uint8Array([0x8e, 0x81, 0x96, 0xbc, 0x2c, 0x93, 0x64, 0x98, 0x62, 0x2c, 0x95, 0x94, 0x8a, 0x4f, 0x94, 0xe9]);
const inspect = (name: string, b: Uint8Array) => (name.endsWith(".csv") ? csvHandler : txtHandler).inspect(b, { rules: DEFAULT_RULES });
const ids = (f: Array<{ typeId: string }>) => f.map((x) => x.typeId).sort();

test("decodeText：BOM 付き UTF-8・UTF-8・Shift_JIS を見分ける", () => {
  expect(decodeText(cat(BOM, enc("氏名")))).toEqual({ text: "氏名", encoding: "utf-8-bom" });
  expect(decodeText(enc("氏名"))).toEqual({ text: "氏名", encoding: "utf-8" });
  expect(decodeText(SJIS)).toEqual({ text: "氏名,電話,部外秘", encoding: "shift_jis" });
});

test("parseCsv：引用符の中のカンマ・改行・二重の引用符", () => {
  expect(parseCsv('a,"b,c","d\ne","f""g"\r\nh,i')).toEqual([["a", "b,c", "d\ne", 'f"g'], ["h", "i"]]);
});

test("CSV：見出しから個人情報らしい列（S2）、欄の個人情報らしい字（S1）、禁止語（S3）", async () => {
  const b = enc("氏名,電話番号,備考\n架空 太郎,090-3141-5926,部外秘\n架空 花子,090-2718-2818,\n");
  const r = await inspect("名簿.csv", b);
  expect(ids(r.findings.filter((f) => f.typeId === "S2"))).toEqual(["S2", "S2"]);
  expect(r.findings.find((f) => f.typeId === "S2")!.where).toContain("1 列目「氏名」");
  expect(r.findings.filter((f) => f.typeId === "S1").length).toBeGreaterThanOrEqual(2);
  expect(r.findings.filter((f) => f.typeId === "S3")).toHaveLength(1);
  expect(r.findings.every((f) => f.action === "review")).toBe(true);
  expect(r.findings.find((f) => f.typeId === "S3")!.where).toBe("2 行 3 列");
});

test("CSV（Shift_JIS）の見出しも読める", async () => {
  const r = await inspect("a.csv", SJIS);
  expect(ids(r.findings)).toEqual(["S2", "S2", "S3"]);
});

test("TXT：行ごとに調べ、場所は行の番号", async () => {
  const r = await inspect("メモ.txt", enc("ふつうの行\n保存先 \\\\fileserver\\share\\a.xlsx\n"));
  expect(r.findings.map((f) => [f.typeId, f.where])).toEqual([["S3", "2 行目"]]);
});

test("字が上限を超える CSV は、途中までと知らせる（notChecked）", async () => {
  const r = await inspect("大.txt", enc("あ".repeat(MAX_CHARS + 5)));
  expect(r.notChecked.map((n) => n.typeId).sort()).toEqual(["S1", "S3"]);
});

test("csv・txt の処理：拡張子で受け、整えても同じバイトで前＝後", async () => {
  expect(csvHandler.accepts("a.CSV", new Uint8Array())).toBe(true);
  expect(csvHandler.accepts("a.txt", new Uint8Array())).toBe(false);
  expect(txtHandler.accepts("a.txt", new Uint8Array())).toBe(true);
  expect(txtHandler.accepts("a.tsv", new Uint8Array())).toBe(false);
  const b = enc("備考\n部外秘\n");
  const t = await txtHandler.tidy(b, new Set(), { keepOrientation: true, rules: DEFAULT_RULES });
  expect(t.bytes).toEqual(b);
  expect(t.counts).toEqual([{ typeId: "S3", before: 1, after: 1, action: "review", kept: false }]);
});
