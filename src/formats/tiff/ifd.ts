// SPDX-License-Identifier: AGPL-3.0-only
// TIFF の IFD を読む（TIFF 6.0 Section 2。docs/types-tiff.md）。JPEG の Exif・PNG の eXIf・TIFF ファイルで共通に使う。
// 位置と長さはすべて先に確かめ、範囲外は TiffError("bad")。循環する IFD は、訪れた位置を覚えて止める。

export class TiffError extends Error {
  constructor(public code: "bad" | "bigtiff") {
    super(`TIFF: ${code}`);
  }
}

/** 型の番号ごとの 1 個の大きさ（TIFF 6.0 p.15–16。13 は IFD〈TIFF Technical Note 1〉を LONG と同じに扱う） */
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

/** valueOffset：値のバイトの位置（4 バイト以内なら項目の中）。size：値のバイト数 */
export type IfdEntry = { tag: number; type: number; count: number; entryOffset: number; valueOffset: number; size: number };
export type Ifd = { offset: number; entries: IfdEntry[]; nextOffset: number; /** 次の IFD の位置の欄の位置 */ nextField: number };

export type Tiff = { bytes: Uint8Array; le: boolean; first: number; u16(p: number): number; u32(p: number): number };

export function openTiff(bytes: Uint8Array): Tiff {
  if (bytes.length < 8) throw new TiffError("bad");
  const order = String.fromCharCode(bytes[0]!, bytes[1]!);
  if (order !== "II" && order !== "MM") throw new TiffError("bad");
  const le = order === "II";
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p: number) => { if (p < 0 || p + 2 > bytes.length) throw new TiffError("bad"); return v.getUint16(p, le); };
  const u32 = (p: number) => { if (p < 0 || p + 4 > bytes.length) throw new TiffError("bad"); return v.getUint32(p, le); };
  const magic = u16(2);
  if (magic === 43) throw new TiffError("bigtiff");
  if (magic !== 42) throw new TiffError("bad");
  return { bytes, le, first: u32(4), u16, u32 };
}

export function readIfd(t: Tiff, offset: number): Ifd {
  const n = t.u16(offset);
  const nextField = offset + 2 + 12 * n;
  if (nextField + 4 > t.bytes.length) throw new TiffError("bad");
  const entries: IfdEntry[] = [];
  for (let k = 0; k < n; k++) {
    const p = offset + 2 + 12 * k;
    const tag = t.u16(p), type = t.u16(p + 2), count = t.u32(p + 4);
    const size = (TYPE_SIZE[type] ?? 0) * count;
    const valueOffset = size <= 4 ? p + 8 : t.u32(p + 8);
    if (valueOffset + size > t.bytes.length) throw new TiffError("bad");
    entries.push({ tag, type, count, entryOffset: p, valueOffset, size });
  }
  return { offset, entries, nextOffset: t.u32(nextField), nextField };
}

/** IFD を指す欄（Exif IFD・GPS IFD・Interoperability IFD・SubIFDs） */
export const SUB_IFD_TAGS: ReadonlySet<number> = new Set([34665, 34853, 40965, 330]);
const MAX_IFDS = 512;
/** 1 つのファイルで読む項目の合計の上限（自分で決めた値。細工したファイルで長く回らないため） */
const MAX_ENTRIES = 100_000;
/** SubIFDs（330）で読む指し先の数の上限（自分で決めた値） */
const MAX_SUBIFDS = 64;

/** chain：0 番目から次の IFD をたどった連なり（ページ・縮小画像）。sub：欄の番号ごとの、指された IFD */
export function walkTiff(t: Tiff): { chain: Ifd[]; sub: Map<number, Ifd[]> } {
  const seen = new Set<number>();
  const chain: Ifd[] = [];
  const sub = new Map<number, Ifd[]>();
  let entries = 0;
  const read = (at: number) => {
    const ifd = readIfd(t, at);
    entries += ifd.entries.length;
    if (entries > MAX_ENTRIES) throw new TiffError("bad");
    return ifd;
  };
  const visitSubs = (ifd: Ifd) => {
    for (const e of ifd.entries) {
      if (!SUB_IFD_TAGS.has(e.tag) || (e.type !== 4 && e.type !== 13)) continue;
      // Exif・GPS・Interoperability の指し先は 1 つだけ（CIPA DC-008 4.6.3）。SubIFDs は上限まで
      if (e.tag !== 330 && e.count !== 1) continue;
      for (let k = 0; k < Math.min(e.count, MAX_SUBIFDS); k++) {
        if (seen.size >= MAX_IFDS) return;
        const at = t.u32(e.valueOffset + 4 * k);
        if (at === 0 || seen.has(at)) continue;
        seen.add(at);
        const child = read(at);
        sub.set(e.tag, [...(sub.get(e.tag) ?? []), child]);
        visitSubs(child);
        // SubIFDs の先は、次の IFD の連なりにもなりうる（縮小画像を何段も持つ TIFF）
        let next = e.tag === 330 ? child.nextOffset : 0;
        while (next !== 0 && !seen.has(next) && seen.size < MAX_IFDS) {
          seen.add(next);
          const n = read(next);
          sub.get(330)!.push(n);
          visitSubs(n);
          next = n.nextOffset;
        }
      }
    }
  };
  let at = t.first;
  while (at !== 0 && !seen.has(at) && seen.size < MAX_IFDS) {
    seen.add(at);
    const ifd = read(at);
    chain.push(ifd);
    visitSubs(ifd);
    at = ifd.nextOffset;
  }
  return { chain, sub };
}
