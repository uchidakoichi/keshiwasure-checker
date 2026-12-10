// SPDX-License-Identifier: AGPL-3.0-only
// 形式ごとに調べる種類の表と、「調べて見つからなかった種類」。見つからなかったことも画面に出して、安心できるようにする。
// PDF の種類は、お守りPDF が実際に調べたルール（FileState.checked）を使う。
import type { Format } from "../common/types.ts";
import type { CheckedType } from "../formats/handler.ts";
import { ja } from "../strings/ja.ts";
import type { FileState } from "./app.ts";

const range = (p: string, a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => `${p}${a + i}`);
/** メタデータの字にかける共通の検査（C1 個人情報らしい字・C2 禁止語）と、ファイル名（F1） */
const TEXT = ["C1", "C2", "F1"];
const OFFICE = range("O", 1, 7);

/** PDF は C1 をお守りPDF のルール（P13）で調べるので C2 と F1 だけ。ZIP の中のファイルの種類は、見つかったときだけ出る */
export const CHECKED_TYPES: Record<Format, readonly string[]> = {
  jpeg: [...range("J", 1, 10), ...TEXT],
  png: [...range("G", 1, 5), ...TEXT],
  tiff: [...range("T", 1, 7), ...TEXT],
  mp4: [...range("V", 1, 5), ...TEXT],
  docx: [...OFFICE, ...range("W", 1, 4), ...TEXT],
  xlsx: [...OFFICE, ...range("X", 1, 6), ...TEXT],
  pptx: [...OFFICE, ...range("P", 1, 3), ...TEXT],
  pdf: ["C2", "F1"],
  csv: ["S1", "S2", "S3", "F1"],
  txt: ["S1", "S3", "F1"],
  zip: [...range("Z", 2, 5), "F1"],
};

/** 調べた種類のうち、見つからず、調べられなかったものでもない種類 */
export function notFoundTypes(s: FileState): CheckedType[] {
  if (s.error || !s.format) return [];
  const all: CheckedType[] = [...(s.checked ?? []), ...CHECKED_TYPES[s.format].map((typeId) => ({ typeId, label: ja.types[typeId]?.name ?? typeId }))];
  const skip = new Set([...s.findings.map((f) => f.typeId), ...s.notChecked.map((n) => n.typeId)]);
  const seen = new Set<string>();
  return all.filter((t) => !skip.has(t.typeId) && !seen.has(t.typeId) && seen.add(t.typeId));
}
