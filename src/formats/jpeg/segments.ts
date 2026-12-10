// SPDX-License-Identifier: AGPL-3.0-only
// JPEG を区切り（マーカー）ごとに読む。置き場所の根拠は docs/types-jpeg.md。

export type JpegSegmentKind =
  | "soi" | "app0_jfif" | "app0_jfxx" | "app1_exif" | "app1_xmp" | "app2_icc" | "app2_mpf" | "app13_iptc" | "app14_adobe"
  | "app_other" | "com" | "image" | "eoi" | "trailing";

/** start〜end は区切り全体（マーカーを含む）。payloadStart は長さの欄の後ろ */
export type JpegSegment = { marker: number; kind: JpegSegmentKind; start: number; end: number; payloadStart: number };

export class JpegError extends Error {
  constructor(public code: "not_jpeg" | "truncated" | "bad_length") {
    super(`JPEG: ${code}`);
  }
}

function startsWith(b: Uint8Array, at: number, s: string): boolean {
  if (at + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
}

function kindOfApp(marker: number, b: Uint8Array, p: number): JpegSegmentKind {
  switch (marker) {
    case 0xe0: return startsWith(b, p, "JFIF\0") ? "app0_jfif" : startsWith(b, p, "JFXX\0") ? "app0_jfxx" : "app_other";
    case 0xe1:
      if (startsWith(b, p, "Exif\0\0")) return "app1_exif";
      if (startsWith(b, p, "http://ns.adobe.com/xap/1.0/\0") || startsWith(b, p, "http://ns.adobe.com/xmp/extension/\0")) return "app1_xmp";
      return "app_other";
    case 0xe2:
      if (startsWith(b, p, "ICC_PROFILE\0")) return "app2_icc";
      if (startsWith(b, p, "MPF\0")) return "app2_mpf";
      return "app_other";
    case 0xed: return startsWith(b, p, "Photoshop 3.0\0") ? "app13_iptc" : "app_other";
    case 0xee: return startsWith(b, p, "Adobe") ? "app14_adobe" : "app_other";
    default: return "app_other";
  }
}

/** SOS のあとの圧縮データの終わり（次の区切りのマーカーの位置）を返す */
function scanEntropy(b: Uint8Array, from: number): number {
  let i = from;
  while (i + 1 < b.length) {
    if (b[i] === 0xff) {
      const n = b[i + 1];
      if (n === 0x00 || (n >= 0xd0 && n <= 0xd7) || n === 0xff) { i += n === 0xff ? 1 : 2; continue; }
      return i;
    }
    i++;
  }
  throw new JpegError("truncated");
}

export function parseJpeg(bytes: Uint8Array): JpegSegment[] {
  const b = bytes;
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw new JpegError("not_jpeg");
  const segs: JpegSegment[] = [{ marker: 0xd8, kind: "soi", start: 0, end: 2, payloadStart: 2 }];
  let i = 2;
  let image: JpegSegment | null = null;
  const closeImage = () => { if (image) { segs.push(image); image = null; } };

  while (true) {
    if (i >= b.length) throw new JpegError("truncated");
    if (b[i] !== 0xff) throw new JpegError("bad_length");
    let m = b[i + 1];
    while (m === 0xff && i + 2 < b.length) { i++; m = b[i + 1]; } // 詰め物の FF
    if (m === undefined) throw new JpegError("truncated");

    if (m === 0xd9) {
      closeImage();
      segs.push({ marker: 0xd9, kind: "eoi", start: i, end: i + 2, payloadStart: i + 2 });
      if (i + 2 < b.length) segs.push({ marker: 0, kind: "trailing", start: i + 2, end: b.length, payloadStart: i + 2 });
      return segs;
    }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) throw new JpegError("bad_length");

    if (i + 4 > b.length) throw new JpegError("truncated");
    const len = (b[i + 2] << 8) | b[i + 3];
    const end = i + 2 + len;
    if (len < 2 || end > b.length) throw new JpegError("bad_length");

    const isApp = (m >= 0xe0 && m <= 0xef) || m === 0xfe;
    if (isApp) {
      closeImage();
      segs.push({ marker: m, kind: m === 0xfe ? "com" : kindOfApp(m, b, i + 4), start: i, end, payloadStart: i + 4 });
      i = end;
      continue;
    }

    // 画素の部分（DQT・DHT・SOF・DRI・SOS など）。続くものは 1 つの区間にまとめる
    if (!image) image = { marker: m, kind: "image", start: i, end, payloadStart: i + 4 };
    i = m === 0xda ? scanEntropy(b, end) : end;
    image.end = i;
  }
}
