// SPDX-License-Identifier: AGPL-3.0-only
// TIFF の型 T1〜T6 を見つける（設計 §5.5・docs/types-tiff.md）。
import type { Finding, Severity } from "../../common/types.ts";
import { openTiff, walkTiff, type Ifd, type Tiff } from "./ifd.ts";
import { entryOk } from "../exif-rules.ts";

/** 整える型と、その型で外すタグ */
export const TIFF_REMOVE_TAGS: Record<string, ReadonlySet<number>> = {
  T1: new Set([34853]),
  // 40091〜40095 は Windows のプロパティ（XPTitle・XPComment・XPAuthor・XPKeywords・XPSubject）
  T2: new Set([34665, 271, 272, 305, 306, 315, 316, 33432, 40091, 40092, 40093, 40094, 40095]),
  T3: new Set([269, 270, 285]),
  // 37724 は Photoshop のレイヤー（ImageSourceData）。塗る前のレイヤーが残ることがある
  T4: new Set([700, 33723, 34377, 37724]),
};
const SEVERITY: Record<string, Severity> = { T1: "high", T2: "check", T3: "high", T4: "check", T5: "high", T6: "check", T7: "check" };
const NAMED = new Set(Object.values(TIFF_REMOVE_TAGS).flatMap((s) => [...s]));

/**
 * 項目が、整える型 typeId で外すものか。T7 は、T1〜T4 のタグでなく、画像を組み立てる欄の普通の形
 * （exif-rules.ts の entryOk。欄の番号・型・数）でもない項目
 */
export function entryOfType(typeId: string, e: { tag: number; type: number; count: number }): boolean {
  if (typeId === "T7") return !NAMED.has(e.tag) && !entryOk("tiff", e.tag, e.type, e.count);
  return !!TIFF_REMOVE_TAGS[typeId]?.has(e.tag);
}
export const TIFF_TIDY_TYPES = ["T1", "T2", "T3", "T4", "T7"];

/** NewSubfileType（254）の 1 のビット＝縮小画像（TIFF 6.0 p.36） */
export function isReduced(t: Tiff, ifd: Ifd): boolean {
  const e = ifd.entries.find((x) => x.tag === 254 && (x.type === 4 || x.type === 3) && x.count === 1);
  return !!e && ((e.type === 4 ? t.u32(e.valueOffset) : t.u16(e.valueOffset)) & 1) === 1;
}

/** タグを整える IFD：ページの連なりと SubIFDs（330）の IFD。where は画面用の場所 */
export function tidyTargets(t: Tiff): Array<{ ifd: Ifd; where: string }> {
  const w = walkTiff(t);
  return [
    ...w.chain.map((ifd, i) => ({ ifd, where: `${i + 1} 番目の IFD` })),
    ...(w.sub.get(330) ?? []).map((ifd, i) => ({ ifd, where: `下位の画像（SubIFD）${i + 1}` })),
  ];
}

export function detectTiff(bytes: Uint8Array): Finding[] {
  const t = openTiff(bytes);
  const w = walkTiff(t);
  const out: Finding[] = [];
  const add = (typeId: string, where: string, action: Finding["action"] = "remove") => out.push({ format: "tiff", typeId, severity: SEVERITY[typeId]!, action, where });
  for (const { ifd, where } of tidyTargets(t)) {
    for (const typeId of TIFF_TIDY_TYPES) if (ifd.entries.some((e) => entryOfType(typeId, e))) add(typeId, where);
  }
  const reduced = w.chain.filter((ifd) => isReduced(t, ifd)).length + (w.sub.get(330)?.length ?? 0);
  const pages = w.chain.length - w.chain.filter((ifd) => isReduced(t, ifd)).length;
  for (let p = 2; p <= pages; p++) add("T5", `${p} ページ目`, "review");
  for (let k = 1; k <= reduced; k++) add("T6", `縮小画像 ${k}`, "review");
  return out;
}

/** ページの数（画面に出す） */
export function tiffPageCount(bytes: Uint8Array): number {
  const t = openTiff(bytes);
  const w = walkTiff(t);
  return w.chain.filter((ifd) => !isReduced(t, ifd)).length;
}
