// SPDX-License-Identifier: AGPL-3.0-only
// 確認の記録（設計 §7）。1 行＝1 ファイル×1 型の縦長の形にし、CSV（BOM 付き UTF-8・CRLF）と印刷用の画面に使う。
// 記録に入れるのは、ファイル名・形式・SHA-256・型・件数・扱いだけ。見つけた字（preview）と場所は入れない。
import { countByType } from "../common/types.ts";
import { ja } from "../strings/ja.ts";
import { outputName, type FileState } from "./app.ts";

export type RecordMeta = { dept: string; checker: string; destination: string };

export type RecordRow = {
  checkedAt: string;
  dept: string;
  checker: string;
  destination: string;
  fileName: string;
  saveName: string;
  format: string;
  sha256Before: string;
  sha256After: string;
  typeId: string;
  typeName: string;
  before: string;
  after: string;
  handling: string;
  version: string;
};

/** CSV の列の順（見出しは ja.record.columns） */
export const RECORD_COLUMNS: Array<keyof RecordRow> = [
  "checkedAt", "dept", "checker", "destination", "fileName", "saveName", "format",
  "sha256Before", "sha256After", "typeId", "typeName", "before", "after", "handling", "version",
];

/** 画面と記録で使う型の名前（決まった名前が無ければ、見つけたときの名前） */
export function typeName(s: FileState, id: string): string {
  return ja.types[id]?.name ?? s.findings.find((x) => x.typeId === id)?.label ?? s.notChecked.find((x) => x.typeId === id)?.label ?? s.result?.notChecked.find((x) => x.typeId === id)?.label ?? id;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** 「2026-12-05 14:03」の形（その PC の時刻） */
export function formatTime(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 記録の 1 ファイル分の行。どのファイルも少なくとも 1 行になる */
export function recordRows(s: FileState, meta: RecordMeta, version: string, now: number): RecordRow[] {
  const r = s.result;
  const base = {
    checkedAt: formatTime(s.checkedAt ?? now),
    dept: meta.dept, checker: meta.checker, destination: meta.destination,
    fileName: s.name,
    saveName: r?.ok ? (s.savedAs ?? (s.saveName?.trim() || outputName(s.name))) : "",
    format: s.format ? ja.formatName[s.format] : "",
    sha256Before: s.sha256,
    sha256After: r?.sha256 ?? "",
    version,
  };
  const row = (typeId: string, name: string, before: string, after: string, handling: string): RecordRow =>
    ({ ...base, typeId, typeName: name, before, after, handling });
  const h = ja.record.handling;

  if (s.error) return [row("", s.errorMessage ?? ja.errors[s.error], "", "", h.error)];

  const rows: RecordRow[] = [];
  if (r) {
    for (const c of r.counts) {
      const unchecked = c.action === "remove" && r.notChecked.some((n) => n.typeId === c.typeId);
      const handling = c.action === "review" ? h.review
        : c.action === "warn" ? h.warn
        : unchecked ? h.afterUnchecked
        : c.kept ? h.kept
        : c.after > 0 ? h.left
        : h.tidied;
      rows.push(row(c.typeId, typeName(s, c.typeId), String(c.before), unchecked ? "" : String(c.after), handling));
    }
    for (const n of r.notChecked) if (!r.counts.some((c) => c.typeId === n.typeId)) rows.push(row(n.typeId, n.label, "", "", h.notChecked));
    if (r.notDone.length > 0) rows.push(row("", ja.record.notDoneName, String(r.notDone.length), "", h.notDone));
  } else {
    for (const [id, n] of countByType(s.findings)) {
      const items = s.findings.filter((x) => x.typeId === id);
      const handling = items.some((x) => x.action === "remove") ? h.untidied : items.some((x) => x.action === "warn") ? h.warn : h.review;
      rows.push(row(id, typeName(s, id), String(n), "", handling));
    }
  }
  // 調べられなかった型は、整える前の時点のものも残す（「見つかりませんでした」と読まれないため）
  for (const n of s.notChecked) if (!rows.some((x) => x.typeId === n.typeId)) rows.push(row(n.typeId, n.label, "", "", h.notChecked));
  if (rows.length === 0) rows.push(row("", ja.record.noneName, "0", r ? "0" : "", h.none));
  if (s.tidyError) rows.push(row("", s.tidyErrorMessage ?? ja.errors[s.tidyError], "", "", h.tidyError));
  return rows;
}

export function allRecordRows(files: FileState[], meta: RecordMeta, version: string, now: number): RecordRow[] {
  return files.flatMap((s) => recordRows(s, meta, version, now));
}

/**
 * CSV の 1 つの値。Excel が式として読む頭の字（= + - @ タブ CR）には ' を付ける（ファイル名に入っていることがあるため）。
 * 区切り・引用符・改行を含むものは "" で囲む
 */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** BOM 付き UTF-8・CRLF の CSV（Excel でそのまま開けるため） */
export function toCsv(rows: RecordRow[]): Uint8Array {
  const lines = [RECORD_COLUMNS.map((k) => csvCell(ja.record.columns[k])).join(",")];
  for (const r of rows) lines.push(RECORD_COLUMNS.map((k) => csvCell(r[k])).join(","));
  const body = new TextEncoder().encode(lines.join("\r\n") + "\r\n");
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(body, 3);
  return out;
}

/** 記録の CSV の名前（確認の記録_20261205-1403.csv） */
export function recordFileName(now: number): string {
  const d = new Date(now);
  return `確認の記録_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.csv`;
}
