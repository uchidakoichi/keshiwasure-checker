// SPDX-License-Identifier: AGPL-3.0-only
// PNG の型 G1〜G5 を見つける（設計 §5.4）。
import type { Finding } from "../../common/types.ts";
import { openTiff, TiffError, walkTiff } from "../tiff/ifd.ts";
import { parsePng, PNG_KEEP, PngError } from "./chunks.ts";
import { exifBeyondOrientation } from "../jpeg/exif.ts";

/** eXIf の中身：向き以外の欄があるか、GPS があるか */
export function exifInfo(data: Uint8Array): { meaningful: boolean; gps: boolean; orientation: number | null } {
  try {
    const t = openTiff(data);
    const w = walkTiff(t);
    const all = [...w.chain, ...[...w.sub.values()].flat()].flatMap((x) => x.entries);
    const o = w.chain[0]?.entries.find((e) => e.tag === 0x0112 && e.type === 3 && e.count === 1);
    const gps = all.some((e) => e.tag === 34853);
    return { meaningful: exifBeyondOrientation(w) || gps || w.chain.length > 1, gps, orientation: o ? t.u16(o.valueOffset) : null };
  } catch (e) {
    if (e instanceof TiffError) throw new PngError("bad");
    throw e;
  }
}

export function detectPng(b: Uint8Array): Finding[] {
  const out: Finding[] = [];
  const add = (typeId: string, severity: Finding["severity"], where: string) => out.push({ format: "png", typeId, severity, action: "remove", where });
  for (const c of parsePng(b)) {
    if (c.type === "") add("G1", "high", `画像の終わり（IEND）の後ろ（${c.end - c.start} バイト）`);
    else if (c.type === "eXIf") {
      const x = exifInfo(b.subarray(c.dataStart, c.dataEnd));
      if (x.meaningful) add("G2", x.gps ? "high" : "check", "Exif（eXIf）");
    } else if (c.type === "tEXt" || c.type === "zTXt" || c.type === "iTXt") add("G3", "check", `文字の欄（${c.type}）`);
    else if (c.type === "tIME") add("G4", "info", "更新日時（tIME）");
    else if (!PNG_KEEP.has(c.type)) add("G5", "check", `独自の塊（${c.type}）`);
  }
  return out;
}
