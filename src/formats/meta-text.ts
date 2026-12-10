// SPDX-License-Identifier: AGPL-3.0-only
// 画像のメタデータから、共通の検査（C1・C2）にかける字を取り出す部品（設計 §5.10）。
// 字は検査にだけ使い、画面・記録・ログには出さない。
import type { NotChecked } from "../common/types.ts";
import { scanTiffTags } from "./scan-tiff.ts";

export type TextItem = { where: string; text: string };

/** 字として読み、NUL と制御の字を区切りにする */
export function clean(s: string): string {
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f�]+/g, "\n").replace(/\n{2,}/g, "\n").trim();
}
export const utf8 = (b: Uint8Array) => clean(new TextDecoder("utf-8").decode(b));
export const utf16 = (b: Uint8Array, le: boolean) => clean(new TextDecoder(le ? "utf-16le" : "utf-16be").decode(b));
export const latin1 = (b: Uint8Array) => clean(new TextDecoder("latin1").decode(b));
/** PNG の tEXt・zTXt は仕様では Latin-1。UTF-8 として正しければ UTF-8 で読む（日本語を UTF-8 で書くアプリがあるため） */
export function utf8OrLatin1(b: Uint8Array): string {
  try {
    return clean(new TextDecoder("utf-8", { fatal: true }).decode(b));
  } catch {
    return latin1(b);
  }
}
/** UTF-8 として正しくなければ Shift_JIS として読む（日本語の古いアプリのコメント） */
export function utf8OrSjis(b: Uint8Array): string {
  try {
    return clean(new TextDecoder("utf-8", { fatal: true }).decode(b));
  } catch {
    return clean(new TextDecoder("shift_jis").decode(b));
  }
}

const XP = new Set([40091, 40092, 40093, 40094, 40095]);
const XMP = 700;
const USER_COMMENT = 37510;

/**
 * TIFF の形（JPEG の Exif・PNG の eXIf・TIFF ファイル）の、字の値を取り出す。
 * ASCII の値・XP 系（UTF-16LE）・UserComment（頭の 8 バイトが文字コード）・XMP（700）。4 バイト以内の値は短いので見ない
 */
export function tiffTexts(b: Uint8Array, where: string): TextItem[] {
  const s = scanTiffTags(b);
  if (!s) return [];
  const out: TextItem[] = [];
  for (const v of s.outOfLine) {
    const raw = b.subarray(v.at, v.at + v.size);
    let text = "";
    if (XP.has(v.tag)) text = utf16(raw, true);
    else if (v.tag === USER_COMMENT && raw.length > 8) {
      const code = latin1(raw.subarray(0, 8));
      text = code.startsWith("UNICODE") ? utf16(raw.subarray(8), s.le) : utf8OrSjis(raw.subarray(8));
    } else if (v.tag === XMP) text = utf8(raw);
    else if (v.type === 2) text = utf8OrSjis(raw);
    if (text) out.push({ where: `${where}の欄（${v.tag}）`, text });
  }
  return out;
}

/** 解いたあとの大きさの上限。1 つのファイルの合計で数える（自分で決めた値。圧縮の爆弾で止めないため） */
export const MAX_INFLATE = 8 * 1024 * 1024;
/** 解く欄の数の上限（自分で決めた値） */
export const MAX_INFLATE_FIELDS = 64;

/** zlib の形（PNG の zTXt・iTXt）を解く。limit（残りの大きさ）を超えたら null */
export async function inflateLimited(data: Uint8Array, limit = MAX_INFLATE): Promise<Uint8Array | null> {
  const ds = new DecompressionStream("deflate");
  const w = ds.writable.getWriter();
  void w.write(data.slice()).catch(() => undefined);
  void w.close().catch(() => undefined);
  const r = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      n += value.length;
      if (n > limit) { await r.cancel().catch(() => undefined); return null; }
      parts.push(value);
    }
  } catch {
    return null;
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export type TextsResult = { items: TextItem[]; pii: boolean; notChecked?: NotChecked[] };
