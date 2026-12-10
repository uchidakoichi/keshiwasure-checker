// SPDX-License-Identifier: AGPL-3.0-only
// テスト専用：架空の内容で TIFF のバイト列（Exif の中身・TIFF ファイル）を組み立てる。
export type Value = number | number[] | string | Uint8Array | Ifd | { blob: Uint8Array } | { rational: Array<[number, number]> };
export type Entry = { tag: number; value: Value; type?: number };
export type Ifd = { entries: Entry[]; next?: Ifd };

const isIfd = (v: Value): v is Ifd => typeof v === "object" && !(v instanceof Uint8Array) && !Array.isArray(v) && "entries" in v;

/** II・MM の TIFF。IFD は書いた順に並べ、値は IFD の直後に置く。blob（画像のデータなど）は最後に置く */
export function buildTiff(endian: "II" | "MM", ifd0: Ifd, capacity = 1 << 16): Uint8Array {
  const le = endian === "II";
  const buf = new Uint8Array(capacity);
  const v = new DataView(buf.buffer);
  let end = 8;
  const blobs: Array<{ at: number; data: Uint8Array }> = [];
  const align = () => { if (end % 2) end++; };
  function writeIfd(ifd: Ifd): number {
    align();
    const at = end;
    const entries = [...ifd.entries].sort((a, b) => a.tag - b.tag);
    v.setUint16(at, entries.length, le);
    end = at + 2 + 12 * entries.length + 4;
    const pending: Array<() => void> = [];
    entries.forEach((e, i) => {
      const p = at + 2 + 12 * i;
      v.setUint16(p, e.tag, le);
      const val = e.value;
      const put = (type: number, count: number, bytes: Uint8Array) => {
        v.setUint16(p + 2, type, le); v.setUint32(p + 4, count, le);
        if (bytes.length <= 4) buf.set(bytes, p + 8);
        else { align(); v.setUint32(p + 8, end, le); buf.set(bytes, end); end += bytes.length; }
      };
      if (typeof val === "number") {
        const type = e.type ?? (val > 0xffff ? 4 : 3);
        const b = new Uint8Array(4); const d = new DataView(b.buffer);
        if (type === 3) d.setUint16(0, val, le); else d.setUint32(0, val, le);
        v.setUint16(p + 2, type, le); v.setUint32(p + 4, 1, le); buf.set(b, p + 8);
      } else if (Array.isArray(val)) {
        const b = new Uint8Array(4 * val.length); const d = new DataView(b.buffer);
        val.forEach((n, k) => d.setUint32(4 * k, n, le));
        put(4, val.length, b);
      } else if (typeof val === "string") {
        const b = new Uint8Array([...new TextEncoder().encode(val), 0]);
        put(2, b.length, b);
      } else if (val instanceof Uint8Array) {
        put(e.type ?? 7, val.length, val);
      } else if ("blob" in val) {
        v.setUint16(p + 2, 4, le); v.setUint32(p + 4, 1, le);
        blobs.push({ at: p + 8, data: val.blob });
      } else if ("rational" in val) {
        const b = new Uint8Array(8 * val.rational.length); const d = new DataView(b.buffer);
        val.rational.forEach(([n, m], k) => { d.setUint32(8 * k, n, le); d.setUint32(8 * k + 4, m, le); });
        put(5, val.rational.length, b);
      } else if (isIfd(val)) {
        v.setUint16(p + 2, 4, le); v.setUint32(p + 4, 1, le);
        pending.push(() => v.setUint32(p + 8, writeIfd(val), le));
      }
    });
    for (const f of pending) f();
    if (ifd.next) { const n = writeIfd(ifd.next); v.setUint32(at + 2 + 12 * entries.length, n, le); }
    return at;
  }
  buf.set(new TextEncoder().encode(endian), 0);
  v.setUint16(2, 42, le);
  v.setUint32(4, writeIfd(ifd0), le);
  for (const b of blobs) { align(); v.setUint32(b.at, end, le); buf.set(b.data, end); end += b.data.length; }
  return buf.slice(0, end);
}

/** 架空の GPS IFD（北緯 35 度・東経 135 度） */
export const GPS_IFD: Ifd = { entries: [{ tag: 1, value: new TextEncoder().encode("N\0"), type: 2 }, { tag: 2, value: { rational: [[35, 1], [0, 1], [0, 1]] } }, { tag: 4, value: { rational: [[135, 1], [0, 1], [0, 1]] } }] };
