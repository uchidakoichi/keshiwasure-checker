// SPDX-License-Identifier: AGPL-3.0-only
// 読み直し：整える処理・検出の処理（segments.ts・exif.ts・detect.ts）を使わず、
// バイト列を先頭から探す別の読み方で数える（設計 §5.3）。
import type { TypeCount } from "../../common/types.ts";
import { scanExifBeyondOrientation, scanTiffTags } from "../scan-tiff.ts";

const EXIF_HEAD = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"

function u16(b: Uint8Array, p: number, le: boolean): number {
  return le ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1];
}
function u32(b: Uint8Array, p: number, le: boolean): number {
  return le ? (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0 : ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
}

/** "FF E1 ?? ?? Exif\0\0" を探し、その TIFF の IFD0 に GPS IFD の指し先（0x8825）があれば 1 と数える */
export function scanGpsMarks(bytes: Uint8Array): number {
  let count = 0;
  for (let i = 0; i + 10 < bytes.length; i++) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xe1) continue;
    if (!EXIF_HEAD.every((c, k) => bytes[i + 4 + k] === c)) continue;
    const t = i + 10; // TIFF の見出し
    if (t + 8 > bytes.length) continue;
    const le = bytes[t] === 0x49 && bytes[t + 1] === 0x49;
    const ifd = t + u32(bytes, t + 4, le);
    if (ifd + 2 > bytes.length) continue;
    const n = u16(bytes, ifd, le);
    for (let k = 0; k < n && ifd + 2 + 12 * k + 2 <= bytes.length; k++) {
      if (u16(bytes, ifd + 2 + 12 * k, le) === 0x8825) { count++; break; }
    }
  }
  return count;
}

/** 区切りを自前で歩く（segments.ts を使わない）。画素の部分（APPn・COM 以外の区切りと圧縮データ・EOI）は 1 本につなぐ */
function walk(b: Uint8Array): { apps: Array<{ marker: number; payload: Uint8Array }>; image: Uint8Array[]; trailing: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const apps: Array<{ marker: number; payload: Uint8Array }> = [];
  const image: Uint8Array[] = [];
  let i = 2;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1]!;
    if (m === 0xff) { i++; continue; }
    if (m === 0xd9) { image.push(b.subarray(i, i + 2)); return { apps, image, trailing: b.length - (i + 2) }; }
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    const end = i + 2 + len;
    if (len < 2 || end > b.length) return null;
    if ((m >= 0xe0 && m <= 0xef) || m === 0xfe) { apps.push({ marker: m, payload: b.subarray(i + 4, end) }); i = end; continue; }
    let j = end;
    if (m === 0xda) {
      // 圧縮データ：FF 00・RST（FF D0〜D7）・詰め物の FF は飛ばし、ほかのマーカーで止まる
      while (j + 1 < b.length && !(b[j] === 0xff && b[j + 1] !== 0x00 && !(b[j + 1]! >= 0xd0 && b[j + 1]! <= 0xd7) && b[j + 1] !== 0xff)) j++;
    }
    image.push(b.subarray(i, j));
    i = j;
  }
  return null;
}

const starts = (p: Uint8Array, s: string) => p.length >= s.length && [...s].every((c, k) => p[k] === c.charCodeAt(0));
const J2_0 = new Set([270, 271, 272, 305, 306, 315, 316, 33432, 40091, 40092, 40093, 40094, 40095]);
const J2_E = new Set([37510, 36867, 36868, 36880, 36881, 36882, 37520, 37521, 37522, 42016, 42032, 42033, 42034, 42035, 42036, 42037]);

/** 型ごとの数（読み直し） */
export function countJpegTypes(b: Uint8Array): Record<string, number> {
  const c: Record<string, number> = { J1: scanGpsMarks(b), J2: 0, J3: 0, J4: 0, J5: 0, J6: 0, J7: 0, J8: 0, J9: 0, J10: 0 };
  const w = walk(b);
  if (!w) return c;
  for (const { marker, payload } of w.apps) {
    if (marker === 0xe1 && starts(payload, "Exif\0\0")) {
      const t = scanTiffTags(payload.subarray(6));
      if (!t) continue;
      const exif = t.sub.get(34665) ?? [];
      if ((t.chain[0] ?? []).some((x) => J2_0.has(x)) || exif.some((x) => x.some((y) => J2_E.has(y))) || scanExifBeyondOrientation(t)) c.J2!++;
      if ((t.chain[1] ?? []).some((x) => x === 513 || x === 514)) c.J3!++;
      if (exif.some((x) => x.includes(37500))) c.J4!++;
    } else if (marker === 0xe0 && starts(payload, "JFIF\0")) {
      if (payload.length >= 14 && ((payload[12]! > 0 && payload[13]! > 0) || payload.length > 14)) c.J3!++;
    } else if (marker === 0xe0 && starts(payload, "JFXX\0")) c.J3!++;
    else if (marker === 0xe1 && (starts(payload, "http://ns.adobe.com/xap/1.0/\0") || starts(payload, "http://ns.adobe.com/xmp/extension/\0"))) c.J5!++;
    else if (marker === 0xed && starts(payload, "Photoshop 3.0\0")) c.J6!++;
    else if (marker === 0xfe) c.J7!++;
    else if (marker === 0xe2 && starts(payload, "MPF\0")) c.J8!++;
    else if (!(marker === 0xe2 && starts(payload, "ICC_PROFILE\0")) && !(marker === 0xee && starts(payload, "Adobe"))) c.J10!++;
  }
  if (w.trailing > 0) c.J9 = 1;
  return c;
}

function imageBytes(b: Uint8Array): Uint8Array | null {
  const w = walk(b);
  if (!w) return null;
  const out = new Uint8Array(w.image.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of w.image) { out.set(p, o); o += p.length; }
  return out;
}

/** 型ごとの前→後と、画素の部分（APPn・COM 以外）が整える前と同じバイト列か */
export function verifyJpeg(before: Uint8Array, after: Uint8Array, removed: Set<string>): { counts: TypeCount[]; imageSame: boolean } {
  const b = countJpegTypes(before), a = countJpegTypes(after);
  const counts: TypeCount[] = [];
  for (const typeId of Object.keys(b)) {
    if (b[typeId] === 0 && a[typeId] === 0) continue;
    counts.push({ typeId, before: b[typeId]!, after: a[typeId]!, action: "remove", kept: b[typeId]! > 0 && !removed.has(typeId) });
  }
  const x = imageBytes(before), y = imageBytes(after);
  const imageSame = !!x && !!y && x.length === y.length && x.every((v, k) => v === y[k]);
  return { counts, imageSame };
}
