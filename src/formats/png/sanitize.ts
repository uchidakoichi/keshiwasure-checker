// SPDX-License-Identifier: AGPL-3.0-only
// 塊単位で外すだけ。残す塊のバイトには触らない（設計 §5.4）。
import { crc32 } from "../../common/crc32.ts";
import { buildOrientationTiff } from "../jpeg/sanitize.ts";
import { parsePng, PNG_KEEP } from "./chunks.ts";
import { exifInfo } from "./detect.ts";

export type PngSanitizeOptions = { remove: Set<string>; keepOrientation: boolean };

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function sanitizePng(b: Uint8Array, o: PngSanitizeOptions): Uint8Array {
  const chunks = parsePng(b);
  const parts: Uint8Array[] = [b.subarray(0, 8)]; // PNG の署名
  for (const c of chunks) {
    const raw = b.subarray(c.start, c.end);
    if (c.type === "") { if (!o.remove.has("G1")) parts.push(raw); continue; }
    if (c.type === "eXIf") {
      const x = exifInfo(b.subarray(c.dataStart, c.dataEnd));
      if (!x.meaningful || !o.remove.has("G2")) { parts.push(raw); continue; }
      if (o.keepOrientation && x.orientation !== null && x.orientation >= 2 && x.orientation <= 8) parts.push(makeChunk("eXIf", buildOrientationTiff(x.orientation)));
      continue;
    }
    const t = c.type === "tEXt" || c.type === "zTXt" || c.type === "iTXt" ? "G3" : c.type === "tIME" ? "G4" : PNG_KEEP.has(c.type) ? null : "G5";
    if (t && o.remove.has(t)) continue;
    parts.push(raw);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
