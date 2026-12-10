// SPDX-License-Identifier: AGPL-3.0-only
// 一般の ZIP を読み書きする（設計 §5.7。置き場所は docs/types-zip.md。PKWARE APPNOTE 6.3.10）。
// Office の zip.ts とは上限と名前の決まりが違うので別にする。中のファイルは read で 1 つずつ解く
// （全部を同時にメモリに持たないため）。解くのは fflate で、解いたあとに長さと CRC を照らす。
import { deflateSync, inflateSync } from "fflate";
import { crc32 } from "../../common/crc32.ts";

/** 上限（自分で決めた値。設計 §5.7・§12。圧縮率は展開後 ratioFrom バイト以上のファイルにだけかける） */
export const ZIP_LIMITS = { total: 2 * 1024 ** 3, entries: 10_000, ratio: 100, ratioFrom: 1024 * 1024 };

export class ZipError extends Error {
  constructor(public code: "unreadable" | "tooBig") {
    super(`zip: ${code}`);
  }
}

export type ZipEntry = {
  /** フォルダは / で終わる */
  name: string;
  dir: boolean;
  encrypted: boolean;
  flags: number;
  method: number;
  crc: number;
  csize: number;
  usize: number;
  dosTime: number;
  dosDate: number;
  /** 付加の欄の Header ID（APPNOTE 4.5.1）。中央の目録とローカルヘッダーの両方 */
  extraIds: number[];
  /** 項目ごとのコメント（APPNOTE 4.3.12）の長さ */
  commentLength: number;
  /** 名前を Shift_JIS として読んだ（UTF-8 の印も Unicode Path も無く、ASCII でない） */
  nameWasSjis: boolean;
  local: number;
};

/**
 * strayBytes：目録から指されていないバイトの数（前に付け足したもの・項目の間・後ろの付け足し）。
 * localMismatch：ローカルヘッダーの名前が中央の目録と違う項目の数（展開する道具によって別の名前で出る）
 */
export type Archive = { entries: ZipEntry[]; comment: Uint8Array; strayBytes: number; localMismatch: number; read(e: ZipEntry): Uint8Array };

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;

function findEocd(b: Uint8Array): number {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 5 && b[i + 3] === 6 && i + 22 + u16(b, i + 20) <= b.length) return i;
  }
  return -1;
}

/** 付加の欄を Header ID と中身に分ける。形が壊れていれば読めない */
function extras(b: Uint8Array): Array<{ id: number; data: Uint8Array }> {
  const out: Array<{ id: number; data: Uint8Array }> = [];
  let at = 0;
  while (at + 4 <= b.length) {
    const id = u16(b, at);
    const len = u16(b, at + 2);
    if (at + 4 + len > b.length) throw new ZipError("unreadable");
    out.push({ id, data: b.subarray(at + 4, at + 4 + len) });
    at += 4 + len;
  }
  return out;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
const sjis = new TextDecoder("shift_jis", { fatal: true });

function decodeName(raw: Uint8Array, flags: number, ex: Array<{ id: number; data: Uint8Array }>): { name: string; sjis: boolean } {
  try {
    if (flags & 0x800) return { name: utf8.decode(raw), sjis: false };
    // Info-ZIP Unicode Path（APPNOTE 4.6.9）：版が 1 で、元の名前のバイトの CRC が合うときだけ使う
    const up = ex.find((x) => x.id === 0x7075);
    if (up && up.data.length >= 5 && up.data[0] === 1 && u32(up.data, 1) === crc32(raw)) return { name: utf8.decode(up.data.subarray(5)), sjis: false };
  } catch {
    throw new ZipError("unreadable");
  }
  if (raw.every((c) => c < 0x80)) return { name: String.fromCharCode(...raw), sjis: false };
  // 印の無い UTF-8（Mac で作った ZIP など）は UTF-8 で読む。読めなければ Shift_JIS。どちらでも読めなければ読めない
  try {
    return { name: utf8.decode(raw), sjis: false };
  } catch { /* Shift_JIS で読む */ }
  try {
    return { name: sjis.decode(raw), sjis: true };
  } catch {
    throw new ZipError("unreadable");
  }
}

/** 展開して安全な名前か（`..`・`.`・空の区切り・\・頭の /・ドライブの名前を断る）。フォルダの最後の / は除いて見る */
function safeName(name: string): boolean {
  const n = name.endsWith("/") ? name.slice(0, -1) : name;
  if (!n || n.includes("\\") || n.startsWith("/") || /^[A-Za-z]:/.test(n) || n.includes("\0")) return false;
  return n.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

export function openArchive(b: Uint8Array): Archive {
  const eocd = findEocd(b);
  if (eocd < 0) throw new ZipError("unreadable");
  const count = u16(b, eocd + 10);
  const cdSize = u32(b, eocd + 12);
  const cdOffset = u32(b, eocd + 16);
  // ZIP64（APPNOTE 4.4.1.4・4.3.15）は扱わない
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError("tooBig");
  if (eocd >= 20 && u32(b, eocd - 20) === 0x07064b50) throw new ZipError("tooBig");
  if (count > ZIP_LIMITS.entries) throw new ZipError("tooBig");
  if (cdOffset + cdSize > eocd) throw new ZipError("unreadable");
  const comment = b.slice(eocd + 22, eocd + 22 + u16(b, eocd + 20));
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  /** ローカルヘッダーから始まる範囲（データ記述子まで） */
  const ranges: Array<[number, number]> = [];
  let localMismatch = 0;
  let total = 0;
  let at = cdOffset;
  for (let i = 0; i < count; i++) {
    if (at + 46 > eocd || u32(b, at) !== 0x02014b50) throw new ZipError("unreadable");
    const nameLen = u16(b, at + 28);
    const extraLen = u16(b, at + 30);
    const commentLength = u16(b, at + 32);
    if (at + 46 + nameLen + extraLen + commentLength > eocd) throw new ZipError("unreadable");
    const flags = u16(b, at + 8);
    const csize = u32(b, at + 20);
    const usize = u32(b, at + 24);
    const local = u32(b, at + 42);
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw new ZipError("tooBig");
    const raw = b.subarray(at + 46, at + 46 + nameLen);
    const ex = extras(b.subarray(at + 46 + nameLen, at + 46 + nameLen + extraLen));
    if (ex.some((x) => x.id === 0x0001)) throw new ZipError("tooBig");
    const { name, sjis: wasSjis } = decodeName(raw, flags, ex);
    if (!safeName(name) || names.has(name)) throw new ZipError("unreadable");
    names.add(name);
    total += usize;
    if (total > ZIP_LIMITS.total) throw new ZipError("tooBig");
    if (usize >= ZIP_LIMITS.ratioFrom && usize > csize * ZIP_LIMITS.ratio) throw new ZipError("tooBig");
    // ローカルヘッダーの付加の欄も数える（中央の目録と違うことがある）
    if (local + 30 > cdOffset || u32(b, local) !== 0x04034b50) throw new ZipError("unreadable");
    const lName = u16(b, local + 26);
    const lExtra = u16(b, local + 28);
    if (local + 30 + lName + lExtra > cdOffset) throw new ZipError("unreadable");
    const localIds = extras(b.subarray(local + 30 + lName, local + 30 + lName + lExtra)).map((x) => x.id);
    const lraw = b.subarray(local + 30, local + 30 + lName);
    if (lraw.length !== raw.length || lraw.some((x, k) => x !== raw[k])) localMismatch++;
    let end = local + 30 + lName + lExtra + csize;
    // データ記述子（APPNOTE 4.3.9）：署名付きなら 16 バイト、無ければ 12 バイト。
    // 中の CRC・大きさが目録と合うときだけデータ記述子と見なす（合わなければ隠れたデータとして数える）
    if (flags & 8) {
      const crc = u32(b, at + 16);
      const sig = end + 16 <= b.length && u32(b, end) === 0x08074b50;
      const d = sig ? end + 4 : end;
      if (d + 12 <= b.length && u32(b, d) === crc && u32(b, d + 4) === csize && u32(b, d + 8) === usize) end = d + 12;
    }
    ranges.push([local, end]);
    entries.push({
      name, dir: name.endsWith("/"), encrypted: (flags & 1) !== 0, flags, method: u16(b, at + 10), crc: u32(b, at + 16), csize, usize,
      dosTime: u16(b, at + 12), dosDate: u16(b, at + 14), extraIds: [...new Set([...ex.map((x) => x.id), ...localIds])], commentLength,
      nameWasSjis: wasSjis, local,
    });
    at += 46 + nameLen + extraLen + commentLength;
  }
  // 全体の圧縮率（小さなファイルに分けた爆弾）
  if (total >= ZIP_LIMITS.ratioFrom && total > b.length * ZIP_LIMITS.ratio) throw new ZipError("tooBig");
  // 目録から指されていないバイトを数える
  let covered = 0;
  let at2 = 0;
  for (const [s0, e0] of ranges.sort((x, y) => x[0] - y[0])) {
    const from = Math.max(s0, at2);
    if (e0 > from) { covered += e0 - from; at2 = e0; }
  }
  // 中央の目録の中で、読んだ項目の後ろに残るバイト（宣言の大きさの中に詰めたもの）も数える
  const cdLeft = Math.max(0, cdOffset + cdSize - at);
  const strayBytes = cdOffset - Math.min(covered, cdOffset) + cdLeft + (eocd - (cdOffset + cdSize)) + (b.length - (eocd + 22 + comment.length));
  return {
    entries,
    comment,
    strayBytes,
    localMismatch,
    read(e) {
      if (e.encrypted) throw new ZipError("unreadable");
      const start = e.local + 30 + u16(b, e.local + 26) + u16(b, e.local + 28);
      if (start + e.csize > cdOffset) throw new ZipError("unreadable");
      const comp = b.subarray(start, start + e.csize);
      let data: Uint8Array;
      if (e.method === 0) {
        if (e.csize !== e.usize) throw new ZipError("unreadable");
        data = comp.slice();
      } else if (e.method === 8) {
        try {
          data = inflateSync(comp, { out: new Uint8Array(e.usize) });
        } catch {
          throw new ZipError("unreadable");
        }
      } else throw new ZipError("unreadable");
      if (data.length !== e.usize || crc32(data) !== e.crc) throw new ZipError("unreadable");
      return data;
    },
  };
}

export type WriteItem = { name: string; dir: boolean; data?: Uint8Array; dosTime: number; dosDate: number };

/**
 * ZIP を書く。名前は UTF-8 で汎用フラグのビット 11 を立てる。付加の欄とコメントは書かない（Z3）。
 * add で 1 つずつ圧縮するので、呼ぶ側は中のファイルを 1 つずつ解いて渡せる（解いた中身を全部は持たない）。
 */
export class ZipWriter {
  private parts: Uint8Array[] = [];
  private central: Uint8Array[] = [];
  private offset = 0;
  private count = 0;
  private enc = new TextEncoder();

  add(it: WriteItem) {
    const name = this.enc.encode(it.dir && !it.name.endsWith("/") ? `${it.name}/` : it.name);
    const data = it.dir ? new Uint8Array(0) : (it.data ?? new Uint8Array(0));
    const crc = crc32(data);
    const deflated = data.length > 0 ? deflateSync(data, { level: 6 }) : data;
    const method = deflated.length < data.length ? 8 : 0;
    const comp = method === 8 ? deflated : data;
    const head = new Uint8Array(30 + name.length);
    const h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(8, method, true);
    h.setUint16(10, it.dosTime, true); h.setUint16(12, it.dosDate, true); h.setUint32(14, crc, true);
    h.setUint32(18, comp.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    head.set(name, 30);
    const cd = new Uint8Array(46 + name.length);
    const c = new DataView(cd.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(10, method, true);
    c.setUint16(12, it.dosTime, true); c.setUint16(14, it.dosDate, true); c.setUint32(16, crc, true);
    c.setUint32(20, comp.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
    // 外部の属性：フォルダは MS-DOS のフォルダの印（0x10）
    c.setUint32(38, it.dir ? 0x10 : 0, true); c.setUint32(42, this.offset, true);
    cd.set(name, 46);
    this.parts.push(head, comp);
    this.central.push(cd);
    this.offset += head.length + comp.length;
    this.count++;
    if (this.offset > 0xfffffffe || this.count > 0xfffe) throw new ZipError("tooBig");
  }

  finish(): Uint8Array {
    const cdSize = this.central.reduce((s, x) => s + x.length, 0);
    if (this.offset + cdSize > 0xfffffffe) throw new ZipError("tooBig");
    const end = new Uint8Array(22);
    const e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, this.count, true); e.setUint16(10, this.count, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, this.offset, true);
    const out = new Uint8Array(this.offset + cdSize + 22);
    let at = 0;
    for (const p of [...this.parts, ...this.central, end]) { out.set(p, at); at += p.length; }
    this.parts = [];
    this.central = [];
    return out;
  }
}

export function writeArchive(items: Iterable<WriteItem>): Uint8Array {
  const w = new ZipWriter();
  for (const it of items) w.add(it);
  return w.finish();
}
