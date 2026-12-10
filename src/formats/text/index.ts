// SPDX-License-Identifier: AGPL-3.0-only
// CSV・TXT（設計 §5.8）。見えない書式は無いので、どれも確認だけ（消さない）。
//   S1 個人情報らしい字（欄・行ごとに C1）、S2 個人情報らしい列（見出し）、S3 禁止語・庁内パスの形（C2）
import { columnKindOf } from "../../../vendor/omamori/rules/pii/patterns.ts";
import { checkText, DEFAULT_RULES, MAX_CHARS, type TextRules } from "../../common/textcheck.ts";
import type { Finding, NotChecked, TypeCount } from "../../common/types.ts";
import type { FormatHandler } from "../handler.ts";
import { parseCsv } from "./csv.ts";
import { decodeText, looksGarbled } from "./decode.ts";

/** お守りPDF の表の見出し（氏名・住所・電話・生年月日）に足す見出し */
const EXTRA_HEADERS = /^(個人番号|マイナンバー|メール|メールアドレス|e-?mail|口座|口座番号|性別|年齢|勤務先|学校名)$/iu;

function scan(text: string, csv: boolean, rules: TextRules): { findings: Finding[]; notChecked: NotChecked[] } {
  const format = csv ? "csv" : "txt";
  const findings: Finding[] = [];
  const notChecked: NotChecked[] = [];
  if (looksGarbled(text)) {
    const reason = "文字コードを読み分けられなかったため、正しく調べられていません（UTF-8・Shift_JIS・UTF-16 で保存し直してください）。";
    notChecked.push({ typeId: "S1", label: "個人情報らしい字", reason }, { typeId: "S3", label: "禁止語・庁内パスの形", reason });
  }
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS);
    const reason = "字が多すぎるため、頭の 200 万字までしか調べていません。";
    notChecked.push({ typeId: "S1", label: "個人情報らしい字", reason }, { typeId: "S3", label: "禁止語・庁内パスの形", reason });
  }
  const push = (t: string, where: string) => {
    for (const h of checkText(t, rules).hits) findings.push({ format, typeId: h.kind === "C1" ? "S1" : "S3", severity: "check", action: "review", where, preview: h.preview });
  };
  if (csv) {
    const rows = parseCsv(text);
    const header = rows[0] ?? [];
    header.forEach((h, c) => {
      const t = h.trim();
      if (!columnKindOf(t) && !EXTRA_HEADERS.test(t)) return;
      const n = rows.slice(1).filter((r) => (r[c] ?? "").trim() !== "").length;
      findings.push({ format, typeId: "S2", severity: "check", action: "review", where: `${c + 1} 列目「${t}」（値 ${n} 件）` });
    });
    rows.forEach((r, i) => r.forEach((cell, c) => { if (cell.trim()) push(cell, `${i + 1} 行 ${c + 1} 列`); }));
  } else {
    text.split(/\r\n|\r|\n/).forEach((line, i) => { if (line.trim()) push(line, `${i + 1} 行目`); });
  }
  return { findings, notChecked };
}

function countsOf(findings: Finding[]): TypeCount[] {
  const m = new Map<string, number>();
  for (const f of findings) m.set(f.typeId, (m.get(f.typeId) ?? 0) + 1);
  return [...m].map(([typeId, n]) => ({ typeId, before: n, after: n, action: "review", kept: false }));
}

function createTextHandler(kind: "csv" | "txt"): FormatHandler {
  const csv = kind === "csv";
  return {
    format: kind,
    accepts: (name) => new RegExp(`\\.${kind}$`, "i").test(name),
    keepable: () => true,
    inspect: async (bytes, ctx) => scan(decodeText(bytes).text, csv, ctx?.rules ?? DEFAULT_RULES),
    async tidy(bytes, _remove, opts) {
      // 見えない書式が無いので、整えるものは無い。同じバイトを返し、確認の数を前＝後で出す
      const r = scan(decodeText(bytes).text, csv, opts.rules ?? DEFAULT_RULES);
      return { bytes, counts: countsOf(r.findings), notChecked: r.notChecked, notDone: [] };
    },
  };
}

export const csvHandler = createTextHandler("csv");
export const txtHandler = createTextHandler("txt");
