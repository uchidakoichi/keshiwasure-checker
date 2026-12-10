// SPDX-License-Identifier: AGPL-3.0-only
// テスト専用：架空の内容で PNG を組み立てる（zlib は Node のものをテストでだけ使う）。
import { crc32, deflateSync } from "node:zlib";

export const SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function chunk(type: string, data: Uint8Array = new Uint8Array()): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** 2×2 の灰色の PNG。before：IHDR の後ろ・IDAT の前に入れる塊。after：IDAT の後ろ・IEND の前。trailing：IEND の後ろ */
export function buildPng(o: { before?: Uint8Array[]; after?: Uint8Array[]; trailing?: Uint8Array } = {}): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, 2); v.setUint32(4, 2); ihdr[8] = 8; ihdr[9] = 0;
  const raw = new Uint8Array([0, 10, 20, 0, 30, 40]);
  return concat([SIG, chunk("IHDR", ihdr), ...(o.before ?? []), chunk("IDAT", deflateSync(raw)), ...(o.after ?? []), chunk("IEND"), o.trailing ?? new Uint8Array()]);
}

export const latin1 = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
