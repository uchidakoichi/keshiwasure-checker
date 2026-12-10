// SPDX-License-Identifier: AGPL-3.0-only
// どの形式の字にもかける共通の検査（設計 §5.10）。
//   C1 個人情報らしい字：お守りPDF の rules/pii/patterns.ts の scanLine（行ごと）
//   C2 禁止語・庁内パスの形：初期値は一般的な例だけ。利用者が足すものは字の並びとして扱う（正規表現にしない）
// 見つけた字は、前後を少し付けて画面に出す（src/common/shown.ts。2026-12-10 から。記録・ログには入れない）。
import { around, shown } from "./shown.ts";
import { scanLine } from "../../vendor/omamori/rules/pii/patterns.ts";

export type TextRules = { words: string[]; paths: string[] };
export const DEFAULT_RULES: TextRules = { words: ["庁内限り", "取扱注意", "部外秘", "秘", "内部資料", "未定稿"], paths: [] };

/** sub：C1 は個人情報の種類（name・phone など）、C2 は word か path */
export type TextHit = { kind: "C1" | "C2"; sub: string; preview: string };

/** 1 回に調べる字の数の上限（自分で決めた値。巨大な CSV などで画面を止めないため） */
export const MAX_CHARS = 2_000_000;

/** 「秘」の 1 字は、囲みの付いた印の形だけ（「秘書課」「秘密」を拾わない） */
const SECRET_MARK = /[〔【（(［[「]秘[〕】）)］\]」]|㊙/gu;
/** 組み込みのパスの形：UNC（\\サーバー\共有）・X:\Users\・file: で始まる URL */
const BUILTIN_PATHS = [/\\\\[A-Za-z0-9][A-Za-z0-9._$-]*\\[^\\\s"'<>|]+/g, /\b[A-Za-z]:\\Users\\/gi, /\bfile:\/\/[^\s"'<>]*/gi];

/**
 * scanLine は英数字の長い並びで、かかる時間が字数の 2 乗で増える。長い行は、少し重ねた区切りに分けてかけ、
 * 同じ始まりの位置の候補は 1 つに数える（区切りの長さ・重なりは自分で決めた値）
 */
const CHUNK = 512;
const OVERLAP = 64;

function scanLongLine(line: string): Array<{ type: string; start: number; end: number }> {
  if (line.length <= CHUNK) return scanLine(line).hits;
  const seen = new Set<string>();
  const out: Array<{ type: string; start: number; end: number }> = [];
  for (let at = 0; at < line.length; at += CHUNK - OVERLAP) {
    for (const h of scanLine(line.slice(at, at + CHUNK)).hits) {
      const key = `${h.type}:${at + h.start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ type: h.type, start: at + h.start, end: at + h.end });
    }
    if (at + CHUNK >= line.length) break;
  }
  return out;
}

const head = (s: string) => shown(s, 400);

function countLiteral(hay: string, needle: string): number {
  if (!needle) return 0;
  const h = hay.toLowerCase(), n = needle.toLowerCase();
  let k = 0;
  for (let i = h.indexOf(n); i >= 0; i = h.indexOf(n, i + n.length)) k++;
  return k;
}

export function checkText(text: string, rules: TextRules, opts: { pii?: boolean } = {}): { hits: TextHit[]; truncated: boolean } {
  if (text.length > MAX_CHARS) return { hits: [], truncated: true };
  const hits: TextHit[] = [];
  if (opts.pii !== false) {
    for (const line of text.split(/\r\n|\r|\n/)) {
      if (!line.trim()) continue;
      for (const h of scanLongLine(line)) hits.push({ kind: "C1", sub: h.type, preview: around(line, h.start, h.end) });
    }
  }
  for (const w of rules.words) {
    const n = w === "秘" ? [...text.matchAll(SECRET_MARK)].length : countLiteral(text, w.trim());
    for (let i = 0; i < n; i++) hits.push({ kind: "C2", sub: "word", preview: w });
  }
  for (const re of BUILTIN_PATHS) for (const m of text.matchAll(re)) hits.push({ kind: "C2", sub: "path", preview: around(text, m.index!, m.index! + m[0].length) });
  for (const p of rules.paths) {
    const n = countLiteral(text, p.trim());
    for (let i = 0; i < n; i++) hits.push({ kind: "C2", sub: "path", preview: head(p) });
  }
  return { hits, truncated: false };
}
