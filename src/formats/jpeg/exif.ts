// SPDX-License-Identifier: AGPL-3.0-only
// APP1（Exif）の中身を読む。タグの番号は docs/types-jpeg.md（CIPA DC-008-2026）。IFD は src/formats/tiff/ifd.ts で読む。
import { openTiff, TiffError, walkTiff, type Ifd, type Tiff } from "../tiff/ifd.ts";
import { JpegError } from "./segments.ts";
import { entryOk, type Scope } from "../exif-rules.ts";

export type ExifSummary = { endian: "II" | "MM"; hasGps: boolean; orientation: number | null };

const TAG_ORIENTATION = 0x0112;
const TAG_GPS_IFD = 0x8825;
const TYPE_SHORT = 3;
/** J2 撮影情報：IFD0（4.6.5 表）と Exif IFD（4.6.6）の欄 */
export const J2_IFD0_TAGS: ReadonlySet<number> = new Set([270, 271, 272, 305, 306, 315, 316, 33432, 40091, 40092, 40093, 40094, 40095]);
export const J2_EXIF_TAGS: ReadonlySet<number> = new Set([37510, 36867, 36868, 36880, 36881, 36882, 37520, 37521, 37522, 42016, 42032, 42033, 42034, 42035, 42036, 42037]);
export const TAG_MAKER_NOTE = 37500;

export type ExifTags = ExifSummary & {
  /** 位置情報の緯度・経度（読めたときだけ。画面に出す。例「北緯 35.33851・東経 139.48799」） */
  gpsText?: string;
  /** J2 に当たる欄があるか */
  hasCaptureInfo: boolean;
  hasMakerNote: boolean;
  /** IFD1 の縮小画像（TIFF の頭からの位置と長さ）。無ければ null */
  thumbnail: { offset: number; length: number } | null;
};

function withTiff<T>(payload: Uint8Array, f: (t: Tiff) => T): T {
  try {
    return f(openTiff(payload.subarray(6)));
  } catch (e) {
    if (e instanceof TiffError) throw new JpegError("bad_length");
    throw e;
  }
}

const has = (ifd: Ifd | undefined, tag: number) => !!ifd?.entries.some((e) => e.tag === tag);

/**
 * 向き（SHORT 1 個）と画像の形の欄のほかに、何か入っているか（exif-rules.ts の一覧の外の欄・形が普通でない向き・3 つ目以降の IFD）。
 * JPEG の J2・PNG の G2 で使う
 */
export function exifBeyondOrientation(w: { chain: Ifd[]; sub: Map<number, Ifd[]> }): boolean {
  const [ifd0, ifd1] = w.chain;
  const bad = (scope: Scope, x: Ifd | undefined) => !!x?.entries.some((e) => !entryOk(scope, e.tag, e.type, e.count));
  if (bad("ifd0", ifd0) || bad("ifd1", ifd1) || w.chain.length > 2) return true;
  return (w.sub.get(34665) ?? []).some((x) => bad("exif", x)) || (w.sub.get(40965) ?? []).some((x) => bad("interop", x));
}

/** GPS IFD の緯度・経度（CIPA DC-008 の GPSLatitudeRef 1・GPSLatitude 2・GPSLongitudeRef 3・GPSLongitude 4）を字にする */
function gpsText(t: Tiff, gps: Ifd | undefined): string | undefined {
  if (!gps) return undefined;
  const e = (tag: number) => gps.entries.find((x) => x.tag === tag);
  const ref = (tag: number) => { const x = e(tag); return x && x.type === 2 ? String.fromCharCode(t.bytes[x.valueOffset]!) : ""; };
  const deg = (tag: number) => {
    const x = e(tag);
    if (!x || x.type !== 5 || x.count !== 3) return null;
    let v = 0;
    for (let k = 0; k < 3; k++) {
      const num = t.u32(x.valueOffset + 8 * k), den = t.u32(x.valueOffset + 8 * k + 4);
      if (den === 0) return null;
      v += num / den / 60 ** k;
    }
    return v;
  };
  const lat = deg(2), lon = deg(4);
  if (lat === null || lon === null || (lat === 0 && lon === 0)) return undefined;
  return `${ref(1) === "S" ? "南緯" : "北緯"} ${lat.toFixed(5)}・${ref(3) === "W" ? "西経" : "東経"} ${lon.toFixed(5)}`;
}

/** payload は "Exif\0\0" から始まる APP1 の中身 */
export function readExifTags(payload: Uint8Array): ExifTags {
  return withTiff(payload, (t) => {
    const w = walkTiff(t);
    const ifd0 = w.chain[0];
    const exifIfds = w.sub.get(34665) ?? [];
    const o = ifd0?.entries.find((e) => e.tag === TAG_ORIENTATION && e.type === TYPE_SHORT);
    const ifd1 = w.chain[1];
    const at = ifd1?.entries.find((e) => e.tag === 513);
    const len = ifd1?.entries.find((e) => e.tag === 514);
    let thumbnail: ExifTags["thumbnail"] = null;
    if (at && len) {
      const offset = t.u32(at.valueOffset), length = t.u32(len.valueOffset);
      if (offset + length > t.bytes.length) throw new JpegError("bad_length");
      thumbnail = { offset, length };
    } else if (at || len) thumbnail = { offset: 0, length: 0 };
    let gps: string | undefined;
    try { gps = gpsText(t, (w.sub.get(34853) ?? [])[0]); } catch { gps = undefined; }
    return {
      ...(gps ? { gpsText: gps } : {}),
      endian: t.le ? "II" : "MM",
      hasGps: has(ifd0, TAG_GPS_IFD),
      orientation: o ? t.u16(o.valueOffset) : null,
      hasCaptureInfo: !!ifd0?.entries.some((e) => J2_IFD0_TAGS.has(e.tag)) || exifIfds.some((x) => x.entries.some((e) => J2_EXIF_TAGS.has(e.tag))) || exifBeyondOrientation(w),
      hasMakerNote: exifIfds.some((x) => has(x, TAG_MAKER_NOTE)),
      thumbnail,
    };
  });
}

/** payload は "Exif\0\0" から始まる APP1 の中身 */
export function readExif(payload: Uint8Array): ExifSummary {
  const { endian, hasGps, orientation } = readExifTags(payload);
  return { endian, hasGps, orientation };
}
