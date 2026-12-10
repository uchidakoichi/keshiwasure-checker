// SPDX-License-Identifier: AGPL-3.0-only
// 目で見て向きが分かる JPEG（灰色の 1 成分・8×8 のブロックごとに 1 色だけの、もっとも単純な baseline JPEG）。
// grid の 1 字が 1 マス（# は黒・それ以外は白）。1 マスは scale×scale ブロック（1 ブロック 8 画素）。
import { app1, concat, seg } from "./jpeg-builder.ts";

class Bits {
  out: number[] = []; cur = 0; n = 0;
  put(v: number, len: number) {
    for (let i = len - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | ((v >> i) & 1);
      if (++this.n === 8) { this.out.push(this.cur); if (this.cur === 0xff) this.out.push(0); this.cur = 0; this.n = 0; }
    }
  }
  end() { if (this.n > 0) this.put((1 << (8 - this.n)) - 1, 8 - this.n); return new Uint8Array(this.out); }
}

// DC は JPEG の規格の表 K.3（輝度の DC）。AC は「ブロックの終わり（0x00）」だけを符号 0 の 1 ビットで持つ表
const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_CODES: Array<[number, number]> = [[0b00, 2], [0b010, 3], [0b011, 3], [0b100, 3], [0b101, 3], [0b110, 3], [0b1110, 4], [0b11110, 5], [0b111110, 6], [0b1111110, 7], [0b11111110, 8], [0b111111110, 9]];

export function buildPictureJpeg(grid: string[], scale: number, exif?: Uint8Array): Uint8Array {
  const bw = grid[0]!.length * scale, bh = grid.length * scale;
  const u16 = (v: number) => [v >> 8, v & 0xff];
  const app0 = seg(0xe0, new Uint8Array([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]));
  const dqt = seg(0xdb, new Uint8Array([0, ...new Array(64).fill(1)]));
  const sof = seg(0xc0, new Uint8Array([8, ...u16(bh * 8), ...u16(bw * 8), 1, 1, 0x11, 0]));
  const dht = seg(0xc4, new Uint8Array([0x00, ...DC_BITS, ...Array.from({ length: 12 }, (_, i) => i), 0x10, 1, ...new Array(15).fill(0), 0x00]));
  const sos = seg(0xda, new Uint8Array([1, 1, 0x00, 0, 63, 0]));
  const bits = new Bits();
  let prev = 0;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const dark = grid[Math.floor(by / scale)]![Math.floor(bx / scale)] === "#";
    const dc = 8 * ((dark ? 30 : 235) - 128); // 量子化 1 の DC は、平均の画素の値（-128 した値）の 8 倍
    const diff = dc - prev; prev = dc;
    const cat = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1;
    bits.put(...DC_CODES[cat]!);
    if (cat > 0) bits.put(diff > 0 ? diff : diff + (1 << cat) - 1, cat);
    bits.put(0, 1); // ブロックの終わり
  }
  return concat([new Uint8Array([0xff, 0xd8]), app0, ...(exif ? [app1(exif)] : []), dqt, sof, dht, sos, bits.end(), new Uint8Array([0xff, 0xd9])]);
}

/** 保存されている向きでは左を指す矢印。向き 6（右に 90 度回して見せる）で正しく表示すると、上を指す */
export const ARROW_LEFT = [
  "............",
  "...#........",
  "..##........",
  ".###########",
  ".###########",
  "..##........",
  "...#........",
  "............",
];
