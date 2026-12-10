// SPDX-License-Identifier: AGPL-3.0-only
// 「残してよい形の欄」の一覧。ここに無い欄は、型の一覧に無くても知らせる（知らない欄を素通りさせない）。
// 見つける側（tiff/ifd で読む）と読み直す側（scan-tiff で読む）の両方が使う。値は TIFF 6.0・CIPA DC-008-2026 の欄の番号。

/** Exif（JPEG の APP1・PNG の eXIf）の IFD0：画像の形・解像度・向き、ほかの IFD の位置 */
export const EXIF_IFD0_STRUCT: ReadonlySet<number> = new Set([254, 256, 257, 258, 259, 262, 274, 277, 282, 283, 284, 296, 529, 530, 531, 532, 34665, 34853]);
/** Exif の IFD1（縮小画像）：画像の形と、縮小画像の位置 */
export const EXIF_IFD1_STRUCT: ReadonlySet<number> = new Set([254, 256, 257, 258, 259, 262, 273, 274, 277, 278, 279, 282, 283, 284, 296, 513, 514, 529, 530, 531, 532]);
/** Exif IFD：版・色空間・画素の数・Interoperability IFD の位置 */
export const EXIF_IFD_STRUCT: ReadonlySet<number> = new Set([36864, 37121, 40960, 40961, 40962, 40963, 40965]);
/** Interoperability IFD：互換の印（R98 など）と版 */
export const EXIF_INTEROP_STRUCT: ReadonlySet<number> = new Set([1, 2, 4096, 4097, 4098]);
export const TAG_ORIENTATION = 274;

export type Scope = "ifd0" | "ifd1" | "exif" | "interop" | "tiff";
const SETS: Record<Exclude<Scope, "tiff">, ReadonlySet<number>> = { ifd0: EXIF_IFD0_STRUCT, ifd1: EXIF_IFD1_STRUCT, exif: EXIF_IFD_STRUCT, interop: EXIF_INTEROP_STRUCT };
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const NUMERIC = new Set([3, 4, 5, 8, 9, 10, 11, 12, 13]);
const POINTERS = new Set([34665, 34853, 40965, 330]);
/** 字（ASCII）を許す欄：Interoperability の互換の印（4 字まで） */
const ASCII_OK: Partial<Record<Scope, ReadonlySet<number>>> = { interop: new Set([1]) };
/** バイトの並び（BYTE・UNDEFINED）を許す欄：版の印・色の並び・JPEG の表・ICC・CFA */
const BYTES_OK: Partial<Record<Scope, ReadonlySet<number>>> = { exif: new Set([36864, 37121, 40960]), interop: new Set([2]), tiff: new Set([347, 34675, 33422]) };

/**
 * 「残してよい形の欄」か。欄の番号が一覧にあるだけでなく、型と数も普通の形であること（字を隠せる形を素通りさせない）。
 * Exif の中（tiff 以外）では、数の値も 48 バイト（RATIONAL 6 個）まで
 */
export function entryOk(scope: Scope, tag: number, type: number, count: number): boolean {
  const set = scope === "tiff" ? TIFF_STRUCT : SETS[scope];
  if (!set.has(tag)) return false;
  if (POINTERS.has(tag)) return (type === 4 || type === 13) && (tag === 330 ? count >= 1 && count <= 64 : count === 1);
  if (tag === TAG_ORIENTATION) return type === 3 && count === 1;
  if (type === 2) return !!ASCII_OK[scope]?.has(tag) && count <= 5;
  if (type === 1 || type === 6 || type === 7) return !!BYTES_OK[scope]?.has(tag) && (scope === "tiff" || count <= 4);
  if (!NUMERIC.has(type)) return false;
  return scope === "tiff" || (TYPE_SIZE[type] ?? 8) * count <= 48;
}

/** TIFF ファイルの IFD：画像を組み立てるのに要る欄（TIFF 6.0 Section 8・Part 2）、SubIFDs、ICC */
export const TIFF_STRUCT: ReadonlySet<number> = new Set([
  254, 255, 256, 257, 258, 259, 262, 263, 264, 265, 266, 273, 274, 277, 278, 279, 280, 281, 282, 283, 284, 286, 287,
  290, 291, 292, 293, 296, 297, 301, 317, 318, 319, 320, 321, 322, 323, 324, 325, 330, 332, 334, 336, 337, 338, 339,
  340, 341, 342, 343, 344, 345, 346, 347, 351, 512, 513, 514, 515, 517, 518, 519, 520, 521, 529, 530, 531, 532, 559,
  33421, 33422, 34675,
]);
