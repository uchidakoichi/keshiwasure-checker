// SPDX-License-Identifier: AGPL-3.0-only
// 読み直し：tiff/ifd・detect・sanitize を使わず、src/formats/scan-tiff.ts の別の読み方で数える（設計 §5.5）。
import type { TypeCount } from "../../common/types.ts";
import { entryOk, TIFF_STRUCT } from "../exif-rules.ts";
import { scanTiffImageData, scanTiffImageParts, scanTiffTags } from "../scan-tiff.ts";

const TAGS: Record<string, number[]> = {
  T1: [34853], T2: [34665, 271, 272, 305, 306, 315, 316, 33432, 40091, 40092, 40093, 40094, 40095], T3: [269, 270, 285], T4: [700, 33723, 34377, 37724],
};

const NAMED = new Set(Object.values(TAGS).flat());
const isT7 = (tag: number, k?: { type: number; count: number }) => !NAMED.has(tag) && !(k ? entryOk("tiff", tag, k.type, k.count) : TIFF_STRUCT.has(tag));

export function countTiffTypes(b: Uint8Array): Record<string, number> {
  const c: Record<string, number> = { T1: 0, T2: 0, T3: 0, T4: 0, T5: 0, T6: 0, T7: 0 };
  const s = scanTiffTags(b);
  if (!s) return c;
  const ifds = [...s.kinds, ...(s.subKinds.get(330) ?? [])];
  for (const k of ifds) {
    const tags = [...k.keys()];
    for (const [id, list] of Object.entries(TAGS)) if (tags.some((x) => list.includes(x))) c[id]!++;
    if ([...k].some(([tag, v]) => isT7(tag, v))) c.T7!++;
  }
  const reduced = s.values.filter((m) => ((m.get(254) ?? 0) & 1) === 1).length;
  c.T5 = Math.max(0, s.chain.length - reduced - 1);
  c.T6 = reduced + (s.sub.get(330)?.length ?? 0);
  return c;
}

export function verifyTiff(before: Uint8Array, after: Uint8Array, removed: Set<string>): { counts: TypeCount[]; imageSame: boolean } {
  const b = countTiffTypes(before), a = countTiffTypes(after);
  const counts: TypeCount[] = [];
  for (const typeId of Object.keys(b)) {
    if (b[typeId] === 0 && a[typeId] === 0) continue;
    const review = typeId === "T5" || typeId === "T6";
    counts.push({ typeId, before: b[typeId]!, after: a[typeId]!, action: review ? "review" : "remove", kept: !review && b[typeId]! > 0 && !removed.has(typeId) });
  }
  const x = scanTiffImageData(before), y = scanTiffImageData(after);
  return { counts, imageSame: !!x && !!y && x.length === y.length && x.every((v, k) => v === y[k]) };
}

/** 型ごとに、指された IFD の中身ごと外すもの（T1＝GPS IFD、T2＝Exif IFD と、その中の Interoperability IFD） */
const OWNED: Record<string, number[]> = { T1: [34853], T2: [34665, 40965] };
/** 探す値の種類の上限（自分で決めた値。探す手間を、ファイルの長さ × この数までに抑える） */
const MAX_NEEDLES = 256;
const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const latin = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

/**
 * 整えて外したはずの値（4 バイトを超えるもの）の並びが、整えたあとのファイルに残っている数。
 * 画像のデータと、整えたあとも残っているタグの値の所は除いて探す（同じ並びがたまたまあっても数えない）。
 * 8 バイト未満の値と、1 種類のバイトだけの値は、たまたま一致しやすいので探さない。
 * 探す値の種類が上限を超える・値の場所の合計がファイルより大きい（細工）ときは、確かめきれないので -1
 */
export function leftoverRemovedValues(before: Uint8Array, after: Uint8Array, removed: Set<string>): number {
  const b = scanTiffTags(before), a = scanTiffTags(after);
  if (!b || !a) return 0;
  const tags = new Set<number>(), owners = new Set<number>();
  for (const id of removed) { for (const t of TAGS[id] ?? []) tags.add(t); for (const o of OWNED[id] ?? []) owners.add(o); }
  const removedTag = (tag: number, type: number, size: number) => tags.has(tag) || (removed.has("T7") && isT7(tag, { type, count: size / (SIZE[type] ?? 1) }));
  const needles = new Set<string>();
  for (const v of b.outOfLine) {
    if (!((v.owner === 0 || v.owner === 330) ? removedTag(v.tag, v.type, v.size) : owners.has(v.owner))) continue;
    const bytes = before.subarray(v.at, v.at + Math.min(v.size, 256));
    if (bytes.length < 8 || bytes.every((x) => x === bytes[0])) continue;
    needles.add(latin(bytes));
    if (needles.size > MAX_NEEDLES) return -1;
  }
  if (needles.size === 0) return 0;
  const masked = after.slice();
  let total = 0;
  for (const v of a.outOfLine) {
    // 正しい TIFF では値どうしは重ならないので、合計はファイルの長さを超えない
    total += v.size;
    if (total > after.length) return -1;
    masked.fill(0, v.at, v.at + v.size);
  }
  for (const p of scanTiffImageParts(after) ?? []) {
    const at = p.byteOffset - after.byteOffset;
    masked.fill(0, at, at + p.length);
  }
  const hay = latin(masked);
  let n = 0;
  for (const s of needles) if (hay.includes(s)) n++;
  return n;
}
