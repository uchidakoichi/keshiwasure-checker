// SPDX-License-Identifier: AGPL-3.0-only
// タグを IFD から抜き（項目を詰め、数を減らす）、外した値のバイトと、Exif・GPS の IFD の中身を 0 で埋める。
// 画像のデータ（strip・tile）は動かさない。ファイルの長さも変えない（設計 §5.5）。
import { readIfd, SUB_IFD_TAGS, TiffError, type Ifd, type Tiff, openTiff } from "./ifd.ts";
import { entryOfType, tidyTargets } from "./detect.ts";

export function sanitizeTiff(bytes: Uint8Array, remove: Set<string>): Uint8Array {
  const t = openTiff(bytes);
  const out = bytes.slice();
  const v = new DataView(out.buffer);
  const types = [...remove];
  const drops = (e: { tag: number; type: number; count: number }) => types.some((id) => entryOfType(id, e));
  /** 指し先の位置を全部読む（LONG・IFD のほか SHORT・SLONG でも。数は 64 まで） */
  const pointers = (e: { type: number; count: number; valueOffset: number }): number[] => {
    if (![3, 4, 9, 13].includes(e.type)) return [];
    const out: number[] = [];
    for (let k = 0; k < Math.min(e.count, 64); k++) out.push(e.type === 3 ? t.u16(e.valueOffset + 2 * k) : t.u32(e.valueOffset + 4 * k));
    return out;
  };
  const zero = (from: number, len: number) => out.fill(0, from, from + len);
  const wiped = new Set<number>();
  // 指された IFD（Exif・GPS など）の中身を、値ごと 0 で埋める
  const wipeIfd = (at: number) => {
    if (at === 0 || wiped.has(at)) return;
    // 上限（walkTiff の IFD の数の上限と同じ）を超えたら、残したまま保存させないよう止める
    if (wiped.size >= 512) throw new TiffError("bad");
    wiped.add(at);
    const ifd = readIfd(t, at);
    for (const e of ifd.entries) {
      if (e.size > 4) zero(e.valueOffset, e.size);
      if ((SUB_IFD_TAGS.has(e.tag) && e.tag !== 330) || e.type === 13) for (const at of pointers(e)) wipeIfd(at);
    }
    zero(at, ifd.nextField + 4 - at);
  };
  const rewrite = (ifd: Ifd) => {
    const keep = ifd.entries.filter((e) => !drops(e));
    if (keep.length === ifd.entries.length) return;
    for (const e of ifd.entries) {
      if (!drops(e)) continue;
      if (e.size > 4) zero(e.valueOffset, e.size);
      // Exif・GPS・Interoperability の IFD と、型が IFD（13）の独自のタグが指す IFD は、中身ごと 0 で埋める
      if (e.tag === 34665 || e.tag === 34853 || e.tag === 40965 || e.type === 13) for (const at of pointers(e)) wipeIfd(at);
    }
    // 残す項目を、元の項目の 12 バイトのまま前へ詰める（4 バイト以内の値は項目の中にあるので一緒に動く）
    const rows = keep.map((e) => bytes.slice(e.entryOffset, e.entryOffset + 12));
    zero(ifd.offset, ifd.nextField + 4 - ifd.offset);
    setU16(t, v, ifd.offset, keep.length);
    rows.forEach((r, k) => out.set(r, ifd.offset + 2 + 12 * k));
    setU32(t, v, ifd.offset + 2 + 12 * keep.length, ifd.nextOffset);
  };
  for (const { ifd } of tidyTargets(t)) rewrite(ifd);
  return out;
}

const setU16 = (t: Tiff, v: DataView, p: number, n: number) => v.setUint16(p, n, t.le);
const setU32 = (t: Tiff, v: DataView, p: number, n: number) => v.setUint32(p, n, t.le);
