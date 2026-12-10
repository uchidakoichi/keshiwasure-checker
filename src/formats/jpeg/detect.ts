// SPDX-License-Identifier: AGPL-3.0-only
// JPEG の型 J1〜J10 を見つける（設計 §5.3・docs/types-jpeg.md）。
import type { Finding, Severity } from "../../common/types.ts";
import { readExifTags } from "./exif.ts";
import { parseJpeg } from "./segments.ts";

const SEVERITY: Record<string, Severity> = { J1: "high", J2: "check", J3: "high", J4: "check", J5: "check", J6: "check", J7: "check", J8: "high", J9: "high", J10: "check" };

/**
 * JFIF の見出し（識別 5・版 2・単位 1・密度 4・縮小画像の幅 1・高さ 1 の 14 バイト）の後ろに、縮小画像などのバイトがあるか。
 * 見出しより短いときは false（区切りの外は読まない）
 */
export function jfifHasExtra(payload: Uint8Array): boolean {
  if (payload.length < 14) return false;
  return (payload[12]! > 0 && payload[13]! > 0) || payload.length > 14;
}

export function detectJpegAll(bytes: Uint8Array): { findings: Finding[]; thumbnails: Uint8Array[] } {
  const segs = parseJpeg(bytes);
  const hasMpf = segs.some((s) => s.kind === "app2_mpf");
  const findings: Finding[] = [];
  const thumbnails: Uint8Array[] = [];
  const add = (typeId: string, where: string, group?: string, preview?: string) =>
    findings.push({ format: "jpeg", typeId, severity: SEVERITY[typeId]!, action: "remove", where, ...(group ? { group } : {}), ...(preview ? { preview } : {}) });
  let nth = 0;
  for (const s of segs) {
    const payload = bytes.subarray(s.payloadStart, s.end);
    switch (s.kind) {
      case "app1_exif": {
        nth++;
        const where = `Exif（APP1 の ${nth} 番目）`;
        const x = readExifTags(payload);
        if (x.hasGps) add("J1", where, "Exif", x.gpsText);
        if (x.hasCaptureInfo) add("J2", where, "Exif");
        if (x.thumbnail) {
          add("J3", `${where}の縮小画像`, "Exif");
          if (x.thumbnail.length > 0) thumbnails.push(payload.slice(6 + x.thumbnail.offset, 6 + x.thumbnail.offset + x.thumbnail.length));
        }
        if (x.hasMakerNote) add("J4", where, "Exif");
        break;
      }
      case "app0_jfif":
        // JFIF の見出し：識別 5・版 2・単位 1・密度 4 のあとに、縮小画像の幅と高さ（各 1 バイト）
        if (jfifHasExtra(payload)) add("J3", "JFIF（APP0）の縮小画像");
        break;
      case "app0_jfxx": add("J3", "JFIF 拡張（APP0）の縮小画像"); break;
      case "app1_xmp": add("J5", "XMP（APP1）"); break;
      case "app13_iptc": add("J6", "IPTC（APP13）"); break;
      case "com": add("J7", "コメント（COM）"); break;
      case "app2_mpf": add("J8", "複数画像の情報（APP2 MPF）", "MPF"); break;
      case "trailing": add("J9", `画像の終わりの後ろ（${s.end - s.start} バイト）`, hasMpf ? "MPF" : undefined); break;
      case "app_other": add("J10", `APP${s.marker - 0xe0}`); break;
      default: break;
    }
  }
  return { findings, thumbnails };
}

export function detectJpeg(bytes: Uint8Array): Finding[] {
  return detectJpegAll(bytes).findings;
}
