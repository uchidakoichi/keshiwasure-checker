// SPDX-License-Identifier: AGPL-3.0-only
// テスト専用：架空の内容で JPEG を組み立てる。
import { readFileSync } from "node:fs";

const BASE = new Uint8Array(readFileSync(new URL("../fixtures/jpeg/base-16x16.jpg", import.meta.url)));

export function app1(payload: Uint8Array): Uint8Array {
  const len = payload.length + 2;
  return concat([new Uint8Array([0xff, 0xe1, len >> 8, len & 0xff]), payload]);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const ascii = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

export const XMP_PAYLOAD = concat([ascii("http://ns.adobe.com/xap/1.0/\0"), ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/"/>')]);

/** 土台の JPEG の APP0（JFIF）の後ろに APP1 を差し込む */
/** マーカーと中身から区切り全体を作る（長さの欄を含む） */
export function seg(marker: number, payload: Uint8Array): Uint8Array {
  const len = payload.length + 2;
  return concat([new Uint8Array([0xff, marker, len >> 8, len & 0xff]), payload]);
}
export { ascii };

/** extra：APP1 の後ろに足す区切り（seg で作ったもの） */
export function buildJpeg(opts: { exif?: Uint8Array[]; xmpBeforeExif?: boolean; trailing?: Uint8Array; extra?: Uint8Array[]; app0?: Uint8Array } = {}): Uint8Array {
  const app0End = 2 + 2 + ((BASE[4] << 8) | BASE[5]); // SOI の後ろは APP0（make_base_jpeg.py の作り）
  const segs: Uint8Array[] = [];
  if (opts.xmpBeforeExif) segs.push(app1(XMP_PAYLOAD));
  for (const e of opts.exif ?? []) segs.push(app1(e));
  segs.push(...(opts.extra ?? []));
  const head = opts.app0 ? concat([BASE.subarray(0, 2), opts.app0]) : BASE.subarray(0, app0End);
  return concat([head, ...segs, BASE.subarray(app0End), opts.trailing ?? new Uint8Array()]);
}

/** "Exif\0\0" から始まる APP1 の中身。GPS は架空の値（北緯 35 度・東経 135 度） */
export function buildExifPayload(opts: { endian: "II" | "MM"; gps?: boolean; orientation?: number }): Uint8Array {
  const le = opts.endian === "II";
  const entries: Array<{ tag: number; type: number; count: number; value: number }> = [];
  if (opts.orientation !== undefined) entries.push({ tag: 0x0112, type: 3, count: 1, value: opts.orientation });
  const gpsPtrIndex = opts.gps ? entries.push({ tag: 0x8825, type: 4, count: 1, value: 0 }) - 1 : -1;
  const ifd0Size = 2 + 12 * entries.length + 4;
  const gpsOffset = 8 + ifd0Size;
  if (gpsPtrIndex >= 0) entries[gpsPtrIndex].value = gpsOffset;
  const gpsSize = opts.gps ? 2 + 12 * 2 + 4 + 24 * 2 : 0;
  const tiff = new Uint8Array(8 + ifd0Size + gpsSize);
  const v = new DataView(tiff.buffer);
  tiff.set(ascii(le ? "II" : "MM"), 0);
  v.setUint16(2, 0x2a, le);
  v.setUint32(4, 8, le);
  v.setUint16(8, entries.length, le);
  entries.forEach((e, i) => {
    const p = 10 + 12 * i;
    v.setUint16(p, e.tag, le); v.setUint16(p + 2, e.type, le); v.setUint32(p + 4, e.count, le);
    if (e.type === 3) v.setUint16(p + 8, e.value, le); else v.setUint32(p + 8, e.value, le);
  });
  if (opts.gps) {
    const g = gpsOffset;
    const dataStart = g + 2 + 24 + 4;
    v.setUint16(g, 2, le);
    [[2, 35], [4, 135]].forEach(([tag, deg], i) => {
      const p = g + 2 + 12 * i;
      const data = dataStart + 24 * i;
      v.setUint16(p, tag, le); v.setUint16(p + 2, 5, le); v.setUint32(p + 4, 3, le); v.setUint32(p + 8, data, le);
      [deg, 0, 0].forEach((n, k) => { v.setUint32(data + 8 * k, n, le); v.setUint32(data + 8 * k + 4, 1, le); });
    });
  }
  return concat([ascii("Exif\0\0"), tiff]);
}
