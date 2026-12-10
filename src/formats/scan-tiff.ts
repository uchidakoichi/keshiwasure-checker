// SPDX-License-Identifier: AGPL-3.0-only
// 読み直し用の、TIFF のタグを集める別の読み方（src/formats/tiff/ifd.ts を使わない）。
// 範囲外や壊れた所は、例外にせずそこで読むのをやめる（読み直しは「見つかった数」だけを返す）。
import { entryOk, type Scope } from "./exif-rules.ts";

export type TagScan = {
  le: boolean;
  /** 0 番目から次の IFD をたどった連なりの、それぞれの IFD のタグ */
  chain: number[][];
  /** Exif IFD（34665）・GPS IFD（34853）など、ほかの IFD から指された IFD のタグ（指した欄の番号ごと） */
  sub: Map<number, number[][]>;
  /** 連なりの IFD ごとの、タグ → 値（4 バイト以内の LONG・SHORT だけ） */
  values: Array<Map<number, number>>;
  /** 連なりの IFD ごとの、タグ → 型と数 */
  kinds: Array<Map<number, { type: number; count: number }>>;
  /** sub と同じ並びの、タグ → 型と数 */
  subKinds: Map<number, Array<Map<number, { type: number; count: number }>>>;
  /** 4 バイトを超える値の場所。owner は、その IFD を指した欄の番号（ページの連なりは 0） */
  outOfLine: Array<{ tag: number; type: number; owner: number; at: number; size: number }>;
};

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

export function scanTiffTags(b: Uint8Array): TagScan | null {
  if (b.length < 8) return null;
  const le = b[0] === 0x49 && b[1] === 0x49;
  if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) return null;
  const u16 = (p: number) => (p + 2 > b.length ? -1 : le ? b[p]! | (b[p + 1]! << 8) : (b[p]! << 8) | b[p + 1]!);
  const u32 = (p: number) => (p + 4 > b.length ? -1 : (le ? (b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16) | (b[p + 3]! << 24)) : ((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!)) >>> 0);
  if (u16(2) !== 42) return null;
  const seen = new Set<number>();
  let budget = 100_000; // 読む項目の合計の上限（自分で決めた値）
  const out: TagScan = { le, chain: [], sub: new Map(), values: [], kinds: [], subKinds: new Map(), outOfLine: [] };
  const readOne = (at: number, owner: number): { tags: number[]; vals: Map<number, number>; kinds: Map<number, { type: number; count: number }>; next: number; ptrs: Array<[number, number[]]> } | null => {
    const n = u16(at);
    if (n < 0 || at + 2 + 12 * n + 4 > b.length || (budget -= n) < 0) return null;
    const tags: number[] = [];
    const vals = new Map<number, number>();
    const kinds = new Map<number, { type: number; count: number }>();
    const ptrs: Array<[number, number[]]> = [];
    for (let k = 0; k < n; k++) {
      const p = at + 2 + 12 * k;
      const tag = u16(p), type = u16(p + 2), count = u32(p + 4);
      tags.push(tag);
      // 同じ番号の欄が 2 つあれば、普通でない形（型 -1）として残す（片方を見落とさないため）
      kinds.set(tag, kinds.has(tag) ? { type: -1, count: 0 } : { type, count });
      const size = (TYPE_SIZE[type] ?? 0) * count;
      if (size > 4) {
        const v = u32(p + 8);
        if (v >= 0 && v + size <= b.length) out.outOfLine.push({ tag, type, owner, at: v, size });
      }
      if ((type === 4 || type === 13) && count === 1) vals.set(tag, u32(p + 8));
      if (type === 3 && count === 1) vals.set(tag, u16(p + 8));
      if ([34665, 34853, 40965, 330].includes(tag) && (type === 3 || type === 4 || type === 9 || type === 13)) {
        // 位置は LONG・IFD のほか、SHORT・SLONG で書かれていてもたどる
        const w = type === 3 ? 2 : 4;
        const list: number[] = [];
        const base = w * count <= 4 ? p + 8 : u32(p + 8);
        for (let i = 0; i < Math.min(count, 64); i++) list.push(w === 2 ? u16(base + 2 * i) : u32(base + 4 * i));
        ptrs.push([tag, list]);
      }
    }
    return { tags, vals, kinds, next: u32(at + 2 + 12 * n), ptrs };
  };
  const visit = (ptrs: Array<[number, number[]]>) => {
    for (const [tag, list] of ptrs) for (const at of list) {
      if (at <= 0 || seen.has(at) || seen.size > 512) continue;
      seen.add(at);
      const r = readOne(at, tag);
      if (!r) continue;
      out.sub.set(tag, [...(out.sub.get(tag) ?? []), r.tags]);
      out.subKinds.set(tag, [...(out.subKinds.get(tag) ?? []), r.kinds]);
      visit(r.ptrs);
      // SubIFDs の先の、次の IFD の連なり
      let next = tag === 330 ? r.next : 0;
      while (next > 0 && !seen.has(next) && seen.size <= 512) {
        seen.add(next);
        const n = readOne(next, 330);
        if (!n) break;
        out.sub.get(330)!.push(n.tags);
        out.subKinds.get(330)!.push(n.kinds);
        visit(n.ptrs);
        next = n.next;
      }
    }
  };
  let at = u32(4);
  while (at > 0 && !seen.has(at) && seen.size <= 512) {
    seen.add(at);
    const r = readOne(at, 0);
    if (!r) break;
    out.chain.push(r.tags);
    out.values.push(r.vals);
    out.kinds.push(r.kinds);
    visit(r.ptrs);
    at = r.next;
  }
  return out;
}

/**
 * 画像のデータ（StripOffsets 273・StripByteCounts 279、TileOffsets 324・TileByteCounts 325）を、
 * ページの連なりと SubIFDs（330）の IFD の順に 1 本につなぐ。読めない所があれば null
 */
export function scanTiffImageData(b: Uint8Array): Uint8Array | null {
  const parts = scanTiffImageParts(b);
  if (!parts) return null;
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** 画像のデータの、ファイルの中の部分（順に）。読めない所があれば null */
export function scanTiffImageParts(b: Uint8Array): Uint8Array[] | null {
  if (b.length < 8) return null;
  const le = b[0] === 0x49 && b[1] === 0x49;
  if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ok = (p: number, n: number) => p >= 0 && p + n <= b.length;
  const u16 = (p: number) => dv.getUint16(p, le);
  const u32 = (p: number) => dv.getUint32(p, le);
  if (!ok(0, 8) || u16(2) !== 42) return null;
  const parts: Uint8Array[] = [];
  let total = 0;
  const arr = (p: number): number[] | null => {
    const type = u16(p + 2), count = u32(p + 4);
    const size = type === 3 ? 2 : type === 4 ? 4 : 0;
    if (!size || count > 1_000_000) return null;
    const base = size * count <= 4 ? p + 8 : u32(p + 8);
    if (!ok(base, size * count)) return null;
    return Array.from({ length: count }, (_, k) => (size === 2 ? u16(base + 2 * k) : u32(base + 4 * k)));
  };
  const one = (at: number): { next: number; subs: number[] } | null => {
    if (!ok(at, 2)) return null;
    const n = u16(at);
    if (!ok(at, 2 + 12 * n + 4)) return null;
    const tag = new Map<number, number>();
    for (let k = 0; k < n; k++) tag.set(u16(at + 2 + 12 * k), at + 2 + 12 * k);
    for (const [o, c] of [[273, 279], [324, 325]] as const) {
      if (!tag.has(o) || !tag.has(c)) continue;
      const offs = arr(tag.get(o)!), lens = arr(tag.get(c)!);
      if (!offs || !lens || offs.length !== lens.length) return null;
      for (let k = 0; k < offs.length; k++) {
        if (!ok(offs[k]!, lens[k]!)) return null;
        // 長さの合計がファイルより大きいのは、同じ所を何度も指す細工（正しい TIFF では起きない）
        total += lens[k]!;
        if (total > b.length) return null;
        parts.push(b.subarray(offs[k]!, offs[k]! + lens[k]!));
      }
    }
    const subs = tag.has(330) ? arr(tag.get(330)!) ?? [] : [];
    return { next: u32(at + 2 + 12 * n), subs: subs.slice(0, 64) };
  };
  const seen = new Set<number>();
  const subs: number[] = [];
  let at = u32(4);
  while (at > 0 && !seen.has(at) && seen.size < 512) {
    seen.add(at);
    const r = one(at);
    if (!r) return null;
    subs.push(...r.subs);
    at = r.next;
  }
  for (let i = 0; i < subs.length && seen.size < 512; i++) {
    // SubIFDs の先と、その次の IFD の連なり（中にさらに SubIFDs があれば subs に足す）
    let s = subs[i]!;
    while (s > 0 && !seen.has(s) && seen.size < 512) {
      seen.add(s);
      const r = one(s);
      if (!r) return null;
      subs.push(...r.subs);
      s = r.next;
    }
  }
  return parts;
}


/** Exif の中に、向き（SHORT 1 個）と画像の形の欄のほかに何か入っているか（exif-rules.ts。読み直し用） */
export function scanExifBeyondOrientation(s: TagScan): boolean {
  const bad = (scope: Scope, k: Map<number, { type: number; count: number }> | undefined) => !!k && [...k].some(([tag, v]) => !entryOk(scope, tag, v.type, v.count));
  if (bad("ifd0", s.kinds[0]) || bad("ifd1", s.kinds[1]) || s.chain.length > 2) return true;
  return (s.subKinds.get(34665) ?? []).some((k) => bad("exif", k)) || (s.subKinds.get(40965) ?? []).some((k) => bad("interop", k));
}
