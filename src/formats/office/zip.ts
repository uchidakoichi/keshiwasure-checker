// SPDX-License-Identifier: AGPL-3.0-only
// Office のファイル（ZIP）を読み書きする。
// 中央の目録は自前で読み、解くのは fflate に任せる。fflate は宣言より大きく解けるデータを黙って切り詰めるため、
// 解いたあとに長さと CRC を照らし、合わなければ読めないとする。
import { inflateSync, zipSync, type Zippable } from "fflate";
import { crc32 } from "../../common/crc32.ts";

/** 展開後の合計と部品の数の上限（自分で決めた値。設計 §5.2・§12） */
export const MAX_TOTAL = 200 * 1024 * 1024;
export const MAX_ENTRIES = 10_000;

export class OfficeError extends Error {
  constructor(public code: "unreadable" | "tooBig" | "encrypted" | "strict" | "mismatch" | "imageChanged") {
    super(`office: ${code}`);
  }
}

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

function findEocd(b: Uint8Array): number {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 5 && b[i + 3] === 6) return i;
  }
  return -1;
}

/** 部品の名前として使えるか（OPC の部品の名前の形。`..`・`.`・空の区切り・\・頭の / を断る） */
function safeName(name: string): boolean {
  if (!name || name.includes("\\") || name.startsWith("/")) return false;
  return name.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/** ZIP を部品の名前→中身にする。読めなければ OfficeError("unreadable")、大きすぎれば OfficeError("tooBig") */
export function readZip(b: Uint8Array): Map<string, Uint8Array> {
  const eocd = findEocd(b);
  if (eocd < 0) throw new OfficeError("unreadable");
  const count = u16(b, eocd + 10);
  const cdOffset = u32(b, eocd + 16);
  // ZIP64（4GB を超えるもの）は扱わない
  if (count === 0xffff || cdOffset === 0xffffffff) throw new OfficeError("tooBig");
  if (count > MAX_ENTRIES) throw new OfficeError("tooBig");
  type Entry = { name: string; flags: number; method: number; crc: number; csize: number; usize: number; local: number };
  const entries: Entry[] = [];
  let at = cdOffset;
  let total = 0;
  const names = new Set<string>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || u32(b, at) !== 0x02014b50) throw new OfficeError("unreadable");
    const nameLen = u16(b, at + 28);
    const e: Entry = {
      flags: u16(b, at + 8), method: u16(b, at + 10), crc: u32(b, at + 16), csize: u32(b, at + 20), usize: u32(b, at + 24), local: u32(b, at + 42),
      name: new TextDecoder("utf-8").decode(b.subarray(at + 46, at + 46 + nameLen)),
    };
    at += 46 + nameLen + u16(b, at + 30) + u16(b, at + 32);
    if (e.name.endsWith("/")) continue; // フォルダの項目
    if (e.flags & 1) throw new OfficeError("unreadable"); // 暗号化
    if (!safeName(e.name)) throw new OfficeError("unreadable");
    const key = e.name.toLowerCase(); // OPC の部品の名前は大文字と小文字を区別しない
    if (names.has(key)) throw new OfficeError("unreadable");
    names.add(key);
    total += e.usize;
    if (total > MAX_TOTAL) throw new OfficeError("tooBig");
    entries.push(e);
  }
  const out = new Map<string, Uint8Array>();
  for (const e of entries) {
    if (e.local + 30 > b.length || u32(b, e.local) !== 0x04034b50) throw new OfficeError("unreadable");
    const start = e.local + 30 + u16(b, e.local + 26) + u16(b, e.local + 28);
    if (start + e.csize > b.length) throw new OfficeError("unreadable");
    const comp = b.subarray(start, start + e.csize);
    let data: Uint8Array;
    if (e.method === 0) {
      if (e.csize !== e.usize) throw new OfficeError("unreadable");
      data = comp.slice();
    } else if (e.method === 8) {
      try {
        data = inflateSync(comp, { out: new Uint8Array(e.usize) });
      } catch {
        throw new OfficeError("unreadable");
      }
    } else throw new OfficeError("unreadable");
    if (data.length !== e.usize || crc32(data) !== e.crc) throw new OfficeError("unreadable");
    out.set(e.name, data);
  }
  return out;
}

/** 部品を ZIP にする。[Content_Types].xml を先頭に置く（OPC の決まりではないが、読む側の多くが前提にする） */
export function writeZip(parts: Map<string, Uint8Array>): Uint8Array {
  const z: Zippable = {};
  const ct = parts.get("[Content_Types].xml");
  // 時刻は決まった値にする（整えた時刻をファイルに残さない）
  const mtime = new Date(1980, 0, 1);
  if (ct) z["[Content_Types].xml"] = [ct, { mtime }];
  for (const [k, v] of parts) if (k !== "[Content_Types].xml") z[k] = [v, { mtime }];
  return zipSync(z, { level: 6 });
}
