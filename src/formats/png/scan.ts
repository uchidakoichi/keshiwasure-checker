// SPDX-License-Identifier: AGPL-3.0-only
// 読み直し：chunks・detect・sanitize を使わず、塊を自前で歩いて数える（設計 §5.4）。
import type { TypeCount } from "../../common/types.ts";
import { scanExifBeyondOrientation, scanTiffTags } from "../scan-tiff.ts";

const KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "cICP", "mDCV", "cLLI", "bKGD", "hIST", "pHYs", "sPLT", "acTL", "fcTL", "fdAT"]);

function walk(b: Uint8Array): { chunks: Array<{ type: string; data: Uint8Array; raw: Uint8Array }>; trailing: number } | null {
  if (b.length < 8 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const chunks: Array<{ type: string; data: Uint8Array; raw: Uint8Array }> = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
    if (i + 12 + len > b.length) return null;
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
    chunks.push({ type, data: b.subarray(i + 8, i + 8 + len), raw: b.subarray(i, i + 12 + len) });
    i += 12 + len;
    if (type === "IEND") return { chunks, trailing: b.length - i };
  }
  return null;
}

export function countPngTypes(b: Uint8Array): Record<string, number> {
  const c: Record<string, number> = { G1: 0, G2: 0, G3: 0, G4: 0, G5: 0 };
  const w = walk(b);
  if (!w) return c;
  for (const { type, data } of w.chunks) {
    if (type === "eXIf") {
      const t = scanTiffTags(data);
      const tags = t ? [...t.chain.flat(), ...[...t.sub.values()].flat(2)] : [];
      if (!t || scanExifBeyondOrientation(t) || tags.includes(34853) || t.chain.length > 1) c.G2!++;
    } else if (type === "tEXt" || type === "zTXt" || type === "iTXt") c.G3!++;
    else if (type === "tIME") c.G4!++;
    else if (!KEEP.has(type)) c.G5!++;
  }
  if (w.trailing > 0) c.G1 = 1;
  return c;
}

/** 残す塊（画素・色など）を 1 本につないだもの */
function kept(b: Uint8Array): Uint8Array | null {
  const w = walk(b);
  if (!w) return null;
  const parts = w.chunks.filter((x) => KEEP.has(x.type)).map((x) => x.raw);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function verifyPng(before: Uint8Array, after: Uint8Array, removed: Set<string>): { counts: TypeCount[]; imageSame: boolean } {
  const b = countPngTypes(before), a = countPngTypes(after);
  const counts: TypeCount[] = [];
  for (const typeId of Object.keys(b)) {
    if (b[typeId] === 0 && a[typeId] === 0) continue;
    counts.push({ typeId, before: b[typeId]!, after: a[typeId]!, action: "remove", kept: b[typeId]! > 0 && !removed.has(typeId) });
  }
  const x = kept(before), y = kept(after);
  return { counts, imageSame: !!x && !!y && x.length === y.length && x.every((v, k) => v === y[k]) };
}
