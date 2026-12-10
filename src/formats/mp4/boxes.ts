// SPDX-License-Identifier: AGPL-3.0-only
// MP4・MOV の箱（atom）を読む・直す（設計 §5.6。置き場所は docs/types-mp4.md）。
// ファイル全体は読まない：最上位の箱の見出しだけを Blob.slice で読み、mdat 以外の箱（moov など）だけを
// メモリに読んで木にする。直すときは、元の Blob の切れ端と直した部分をつないだ Blob を作る（コピーしない）。

/** 上限（自分で決めた値）：一度に読む箱の合計・入れ子の深さ・箱の数 */
export const MP4_LIMITS = { inMemory: 64 * 1024 * 1024, depth: 16, boxes: 100_000 };
export type Mp4Limits = typeof MP4_LIMITS;

export class Mp4Error extends Error {
  constructor(public code: "unreadable" | "tooBig") {
    super(`mp4: ${code}`);
  }
}

export type Box = {
  /** 4 字（0xA9 は ©。ilst の項目は鍵の番号のバイトをそのまま字にしたもの） */
  type: string;
  /** ファイルの中の位置と大きさ（見出しを含む） */
  start: number;
  size: number;
  headerSize: number;
  /** 中の箱が始まる所（ファイルの中の位置）。版とフラグ・stsd の数などを飛ばした後 */
  bodyStart?: number;
  children?: Box[];
  uuid?: string;
};

/** 中に箱を持つ種類 */
const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "udta", "edts", "dinf", "mvex", "moof", "traf", "ilst", "tref", "mfra"]);
/** 空きの箱。最上位のものは、小さければ読む（読み直しで、外した値が残っていないかを探すため） */
const PAD = new Set(["free", "skip", "wide"]);
/** 読む空きの箱の大きさの上限（自分で決めた値。大きな空きは予約の詰め物で、読むとメモリを使うだけ） */
export const PAD_MAX = 16 * 1024 * 1024;
/** 最上位の箱を読むか（mdat＝映像・音と、大きな空きは読まない） */
export const isLoaded = (t: { type: string; size: number }) => t.type !== "mdat" && !(PAD.has(t.type) && t.size > PAD_MAX);

const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!).replace(/\xa9/g, "©");
const be32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const be64 = (b: Uint8Array, at: number) => be32(b, at) * 2 ** 32 + be32(b, at + 4);
const isType = (t: string) => /^[\x20-\x7e©]{4}$/.test(t);

type Header = { type: string; size: number; headerSize: number; uuid?: string };

/** 見出しを読む。end は親の終わり（最上位はファイルの終わり） */
function parseHeader(b: Uint8Array, at: number, pos: number, end: number, top: boolean): Header {
  if (at + 8 > b.length) throw new Mp4Error("unreadable");
  let size = be32(b, at);
  const type = fourcc(b, at + 4);
  let headerSize = 8;
  if (size === 1) {
    if (at + 16 > b.length) throw new Mp4Error("unreadable");
    size = be64(b, at + 8);
    if (!Number.isSafeInteger(size)) throw new Mp4Error("tooBig");
    headerSize = 16;
  } else if (size === 0) {
    // 大きさ 0 は最上位の最後の箱だけ（Apple「Atoms」）
    if (!top) throw new Mp4Error("unreadable");
    size = end - pos;
  }
  let uuid: string | undefined;
  if (type === "uuid") {
    if (at + headerSize + 16 > b.length) throw new Mp4Error("unreadable");
    uuid = [...b.subarray(at + headerSize, at + headerSize + 16)].map((x) => x.toString(16).padStart(2, "0")).join("");
    headerSize += 16;
  }
  if (size < headerSize || pos + size > end) throw new Mp4Error("unreadable");
  return { type, size, headerSize, ...(uuid ? { uuid } : {}) };
}

export async function readTopLevel(blob: Blob, limits: Mp4Limits = MP4_LIMITS): Promise<Box[]> {
  const out: Box[] = [];
  let pos = 0;
  while (pos < blob.size) {
    if (out.length >= limits.boxes) throw new Mp4Error("tooBig");
    const head = new Uint8Array(await blob.slice(pos, pos + 32).arrayBuffer());
    const h = parseHeader(head, 0, pos, blob.size, true);
    if (!isType(h.type)) throw new Mp4Error("unreadable");
    out.push({ type: h.type, start: pos, size: h.size, headerSize: h.headerSize, ...(h.uuid ? { uuid: h.uuid } : {}) });
    pos += h.size;
  }
  if (out.length === 0) throw new Mp4Error("unreadable");
  return out;
}

/** meta が QuickTime の形（版とフラグが無い）か ISO の形（FullBox）か：直後が hdlr の見出しかで見分ける */
function metaBodyOffset(b: Uint8Array, bodyAt: number, end: number): number {
  if (bodyAt + 8 <= end && fourcc(b, bodyAt + 4) === "hdlr") return 0;
  if (bodyAt + 12 <= end && fourcc(b, bodyAt + 8) === "hdlr") return 4;
  return 4;
}

export type Loaded = { tree: Box[]; bytesOf(b: Box): Uint8Array };

/** mdat などを除く最上位の箱を読み、中を木にする */
export async function loadBoxes(blob: Blob, top: Box[], limits: Mp4Limits = MP4_LIMITS): Promise<Loaded> {
  const load = top.filter(isLoaded);
  if (load.reduce((n, t) => n + t.size, 0) > limits.inMemory) throw new Mp4Error("tooBig");
  const buffers = new Map<Box, { buf: Uint8Array; base: number }>();
  let count = top.length;
  const tree: Box[] = [];

  const parseChildren = (buf: Uint8Array, base: number, from: number, end: number, depth: number, parent: string): Box[] => {
    if (depth > limits.depth) throw new Mp4Error("tooBig");
    const kids: Box[] = [];
    let at = from;
    while (at + 8 <= end) {
      if (++count > limits.boxes) throw new Mp4Error("tooBig");
      const h = parseHeader(buf, at, at, end, false);
      const k: Box = { type: h.type, start: base + at, size: h.size, headerSize: h.headerSize, ...(h.uuid ? { uuid: h.uuid } : {}) };
      fill(k, buf, base, at, depth, parent);
      kids.push(k);
      at += h.size;
    }
    // 4 バイト未満の端（0 の詰め物）は許す
    if (at < end && buf.subarray(at, end).some((x) => x !== 0)) throw new Mp4Error("unreadable");
    return kids;
  };

  const fill = (k: Box, buf: Uint8Array, base: number, at: number, depth: number, parent: string) => {
    const end = at + k.size;
    const body = at + k.headerSize;
    let from: number | undefined;
    if (k.type === "meta") from = body + metaBodyOffset(buf, body, end);
    else if (k.type === "stsd") from = body + 8; // 版とフラグ・数
    else if (CONTAINERS.has(k.type)) from = body;
    else if (parent === "ilst") from = body; // ilst の項目の中は data などの箱
    if (from === undefined) return;
    k.bodyStart = base + from;
    k.children = parseChildren(buf, base, from, end, depth + 1, k.type);
  };

  for (const t of top) {
    const box: Box = { ...t };
    tree.push(box);
    if (!isLoaded(t)) continue;
    const buf = new Uint8Array(await blob.slice(t.start, t.start + t.size).arrayBuffer());
    if (buf.length !== t.size) throw new Mp4Error("unreadable");
    buffers.set(box, { buf, base: t.start });
    fill(box, buf, t.start, 0, 0, "");
  }

  const topOf = (b: Box) => tree.find((t) => b.start >= t.start && b.start + b.size <= t.start + t.size && buffers.has(t));
  return {
    tree,
    bytesOf(b) {
      const t = topOf(b);
      if (!t) throw new Mp4Error("unreadable");
      const { buf, base } = buffers.get(t)!;
      return buf.subarray(b.start - base, b.start - base + b.size);
    },
  };
}

/** 箱を、深さ優先で、親からの道筋と一緒にたどる */
export function* walk(boxes: Box[], path: string[] = []): Generator<{ box: Box; path: string[] }> {
  for (const b of boxes) {
    const p = [...path, b.type];
    yield { box: b, path: p };
    if (b.children) yield* walk(b.children, p);
  }
}

export type Patch = { at: number; bytes: Uint8Array };

/** 同じ大きさの free の箱にして、中身を 0 で埋める（大きさ 1 の箱は 64 ビットの大きさのまま） */
export function freeBox(b: Box): Patch {
  const bytes = new Uint8Array(b.size);
  const v = new DataView(bytes.buffer);
  const large = b.headerSize - (b.uuid ? 16 : 0) === 16;
  if (large) {
    v.setUint32(0, 1);
    v.setUint32(8, Math.floor(b.size / 2 ** 32));
    v.setUint32(12, b.size >>> 0);
  } else v.setUint32(0, b.size);
  bytes.set([0x66, 0x72, 0x65, 0x65], 4); // "free"
  return { at: b.start, bytes };
}

/** 直した部分を当てた Blob（元の切れ端をつなぐのでコピーしない）。重なり・外れは例外 */
export function applyPatches(blob: Blob, patches: Patch[]): Blob {
  const ps = [...patches].sort((a, b) => a.at - b.at);
  const parts: BlobPart[] = [];
  let pos = 0;
  for (const p of ps) {
    if (p.at < pos || p.at + p.bytes.length > blob.size) throw new Error("mp4: patch overlaps or is out of range");
    if (p.at > pos) parts.push(blob.slice(pos, p.at));
    parts.push(p.bytes as Uint8Array<ArrayBuffer>);
    pos = p.at + p.bytes.length;
  }
  if (pos < blob.size) parts.push(blob.slice(pos));
  return new Blob(parts);
}
