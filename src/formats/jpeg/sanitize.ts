// SPDX-License-Identifier: AGPL-3.0-only
// 区切り単位で外すだけ。画素の部分には触らない（設計 §5.3）。
import { jfifHasExtra } from "./detect.ts";
import { readExif } from "./exif.ts";
import { parseJpeg, type JpegSegmentKind } from "./segments.ts";

/** remove：整える型（J1〜J10）。J1〜J4 のどれかがあれば Exif 全体を外し、向きだけの最小の Exif を入れ直す */
export type JpegSanitizeOptions = { remove: Set<string>; keepOrientation: boolean };

/** 向きの値だけを IFD0 に入れた TIFF（MM）。JPEG の Exif・PNG の eXIf の中身に使う */
export function buildOrientationTiff(orientation: number): Uint8Array {
  const out = new Uint8Array(26);
  const v = new DataView(out.buffer);
  out.set([0x4d, 0x4d, 0x00, 0x2a], 0);
  v.setUint32(4, 8); // IFD0 の位置
  v.setUint16(8, 1); // 項目の数
  v.setUint16(10, 0x0112); v.setUint16(12, 3); v.setUint32(14, 1); v.setUint16(18, orientation);
  // 20〜21 は値の残り、22〜25 は次の IFD の位置（0）
  return out;
}

/** 向きの値だけを IFD0 に入れた APP1（マーカーと長さを含む区切り全体） */
export function buildMinimalExif(orientation: number): Uint8Array {
  const tiff = buildOrientationTiff(orientation);
  const out = new Uint8Array(4 + 6 + tiff.length);
  out.set([0xff, 0xe1, 0x00, 2 + 6 + tiff.length, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  out.set(tiff, 10);
  return out;
}

/** 型ごとに外す区切り（J1〜J4・J3 の JFIF は別に扱う） */
const DROP: Partial<Record<JpegSegmentKind, string>> = {
  app0_jfxx: "J3", app1_xmp: "J5", app13_iptc: "J6", com: "J7", app2_mpf: "J8", trailing: "J9", app_other: "J10",
};

export function sanitizeJpeg(bytes: Uint8Array, opts: JpegSanitizeOptions): Uint8Array {
  const segs = parseJpeg(bytes);
  const dropExif = ["J1", "J2", "J3", "J4"].some((t) => opts.remove.has(t));
  let orientation: number | null = null;
  if (dropExif) {
    for (const s of segs) {
      if (s.kind !== "app1_exif") continue;
      const o = readExif(bytes.subarray(s.payloadStart, s.end)).orientation;
      if (orientation === null && o !== null) orientation = o;
    }
  }
  const keepOri = opts.keepOrientation && orientation !== null && orientation >= 2 && orientation <= 8;
  const parts: Uint8Array[] = [];
  let inserted = false;
  for (const s of segs) {
    if (s.kind === "app1_exif" && dropExif) {
      if (keepOri && !inserted) { parts.push(buildMinimalExif(orientation!)); inserted = true; }
      continue;
    }
    if (s.kind === "app0_jfif" && opts.remove.has("J3") && jfifHasExtra(bytes.subarray(s.payloadStart, s.end))) {
      // JFIF の見出し（14 バイト）だけを残し、縮小画像の寸法を 0 にする（区切りの中だけを読む）
      const head = bytes.slice(s.payloadStart, s.payloadStart + 14);
      head[12] = 0; head[13] = 0;
      parts.push(new Uint8Array([0xff, 0xe0, 0x00, 16]), head);
      continue;
    }
    const t = DROP[s.kind];
    if (t && opts.remove.has(t)) continue;
    parts.push(bytes.subarray(s.start, s.end));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
