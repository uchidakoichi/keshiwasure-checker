// SPDX-License-Identifier: AGPL-3.0-only
// PNG を塊（チャンク）ごとに読む（W3C PNG Third Edition 5.2〜5.5。docs/types-png.md）。CRC も確かめる。
import { crc32 } from "../../common/crc32.ts";

export class PngError extends Error {
  constructor(public code: "bad") {
    super(`PNG: ${code}`);
  }
}

export const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** start〜end は塊全体（長さ・種類・中身・CRC）。type が "" のものは IEND の後ろのバイト */
export type PngChunk = { type: string; start: number; end: number; dataStart: number; dataEnd: number };

export function parsePng(b: Uint8Array): PngChunk[] {
  if (b.length < 8 || !PNG_SIG.every((x, i) => b[i] === x)) throw new PngError("bad");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: PngChunk[] = [];
  let i = 8;
  while (true) {
    if (i + 12 > b.length) throw new PngError("bad");
    const len = v.getUint32(i);
    if (len > 0x7fffffff || i + 12 + len > b.length) throw new PngError("bad");
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (!/^[A-Za-z]{4}$/.test(type)) throw new PngError("bad");
    if (crc32(b.subarray(i + 4, i + 8 + len)) !== v.getUint32(i + 8 + len)) throw new PngError("bad");
    if (out.length === 0 && type !== "IHDR") throw new PngError("bad");
    out.push({ type, start: i, end: i + 12 + len, dataStart: i + 8, dataEnd: i + 8 + len });
    i += 12 + len;
    if (type === "IEND") {
      if (i < b.length) out.push({ type: "", start: i, end: b.length, dataStart: i, dataEnd: b.length });
      return out;
    }
  }
}

/** 残す塊（画素・色・寸法・アニメーション。設計 §5.4） */
export const PNG_KEEP: ReadonlySet<string> = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCV", "cLLI", "bKGD", "hIST", "pHYs", "sPLT", "acTL", "fcTL", "fdAT"]);
