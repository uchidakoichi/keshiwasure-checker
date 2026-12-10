// SPDX-License-Identifier: AGPL-3.0-only
// 設定（%LOCALAPPDATA%\KeshiwasureChecker\settings.json。起動役の /api/settings）の、禁止語とパスの形。
// 設定は細工されている前提で読み、形の違う値は捨てる。
import { DEFAULT_RULES, type TextRules } from "../common/textcheck.ts";

/** 一覧の数と、1 つの長さの上限（自分で決めた値） */
export const MAX_ENTRIES = 200;
const MAX_LENGTH = 200;

function list(v: unknown, fallback: string[]): string[] {
  if (!Array.isArray(v)) return [...fallback];
  const out = v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter((x) => x && x.length <= MAX_LENGTH);
  return [...new Set(out)].slice(0, MAX_ENTRIES);
}

export function rulesFromSettings(s: unknown): TextRules {
  const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  return { words: list(o.words, DEFAULT_RULES.words), paths: list(o.paths, DEFAULT_RULES.paths) };
}

export function withRules(s: unknown, rules: TextRules): Record<string, unknown> {
  const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  return { schemaVersion: 1, ...o, words: rules.words, paths: rules.paths };
}

export const linesToList = (t: string) => list(t.split(/\r\n|\r|\n/), []);
export const listToLines = (l: string[]) => l.join("\n");

// 確認の記録の所属・確認者・公開先（設計 §7・§9）。前回の値と、これまでに使った値（候補）を持つ。
// ファイル名・SHA-256 などの記録の中身は、設定には入れない。
export type RecordField = "dept" | "checker" | "destination";
export type RecordPrefs = { last: Record<RecordField, string>; history: Record<RecordField, string[]> };
export const RECORD_FIELDS: RecordField[] = ["dept", "checker", "destination"];
/** 候補の数と、1 つの長さの上限（自分で決めた値） */
export const HISTORY_ENTRIES = 10;
export const META_LENGTH = 100;

const metaValue = (v: unknown) => (typeof v === "string" ? v.replace(/[\r\n\t]/g, " ").trim().slice(0, META_LENGTH) : "");

export function recordPrefsFromSettings(s: unknown): RecordPrefs {
  const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  const r = (o.record && typeof o.record === "object" ? o.record : {}) as Record<string, unknown>;
  const h = (r.history && typeof r.history === "object" ? r.history : {}) as Record<string, unknown>;
  const last = {} as Record<RecordField, string>;
  const history = {} as Record<RecordField, string[]>;
  for (const k of RECORD_FIELDS) {
    last[k] = metaValue(r[k]);
    history[k] = Array.isArray(h[k]) ? [...new Set((h[k] as unknown[]).map(metaValue).filter(Boolean))].slice(0, HISTORY_ENTRIES) : [];
  }
  return { last, history };
}

/** 使った値を前回の値にし、候補の頭に足す（同じ値は 1 つにし、古いものから落とす）。ほかの設定は残す */
export function withRecordMeta(s: unknown, meta: Record<RecordField, string>): Record<string, unknown> {
  const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  const prev = recordPrefsFromSettings(o);
  const record: Record<string, unknown> = {};
  const history: Record<string, string[]> = {};
  for (const k of RECORD_FIELDS) {
    const v = metaValue(meta[k]);
    record[k] = v;
    history[k] = (v ? [v, ...prev.history[k].filter((x) => x !== v)] : prev.history[k]).slice(0, HISTORY_ENTRIES);
  }
  record.history = history;
  return { schemaVersion: 1, ...o, record };
}

// 文字の大きさと、種類ごとの印の初期値（設計 §9）
export type FontScale = "normal" | "large" | "xlarge";
export const FONT_SCALES: FontScale[] = ["normal", "large", "xlarge"];

/**
 * 「初めから印を外す」を選べる種類（整える型になることのある種類。PDF の型はお守りPDF のルールの名前なので、ここには入れない）。
 * 必ず整える種類（ファイルの中で印を外せない種類）には効かない
 */
export const MARKABLE_TYPES = [
  "J1", "J2", "J3", "J4", "J5", "J6", "J7", "J8", "J9",
  "G1", "G2", "G3", "G4", "G5",
  "T1", "T2", "T3", "T4", "T7",
  "O1", "O2", "O4", "O6", "W1", "W2", "W3", "X4", "P1",
  "Z2", "Z3", "V1", "V2", "V3", "V4",
];

export type UiPrefs = { fontScale: FontScale; unchecked: string[] };

export function uiPrefsFromSettings(s: unknown): UiPrefs {
  const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  const fontScale = FONT_SCALES.includes(o.fontScale as FontScale) ? (o.fontScale as FontScale) : "normal";
  const unchecked = Array.isArray(o.uncheckedTypes) ? [...new Set(o.uncheckedTypes.filter((x): x is string => typeof x === "string" && MARKABLE_TYPES.includes(x)))] : [];
  return { fontScale, unchecked };
}

/**
 * 記録を作ったときに覚える設定（禁止語とパスの形も今の値を一緒に書く）。
 * 設定を読めなかったときは null（書くと、読めなかった禁止語とパスの形が初期値で上書きされ、.bak からも消えるため）
 */
export function settingsWithMeta(s: unknown, loaded: boolean, rules: TextRules, meta: Record<RecordField, string>): Record<string, unknown> | null {
  return loaded ? withRecordMeta(withRules(s, rules), meta) : null;
}

export function withUiPrefs(s: unknown, p: UiPrefs): Record<string, unknown> {
  const o = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
  return { schemaVersion: 1, ...o, fontScale: p.fontScale, uncheckedTypes: p.unchecked.filter((x) => MARKABLE_TYPES.includes(x)) };
}
