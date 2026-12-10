// SPDX-License-Identifier: AGPL-3.0-only
// テスト用の MP4・MOV を箱から組み立てる（映像の中身は無い。箱の作りだけ）。置き場所は docs/types-mp4.md。

export const u16 = (v: number) => new Uint8Array([(v >>> 8) & 0xff, v & 0xff]);
export const u32 = (v: number) => new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
export const u64 = (v: number) => new Uint8Array([...u32(Math.floor(v / 2 ** 32)), ...u32(v >>> 0)]);
/** 4 字の種類（© は 0xA9） */
export const fourcc = (t: string) => new Uint8Array([...t].map((c) => (c === "©" ? 0xa9 : c.charCodeAt(0))));
export const utf8 = (s: string) => new TextEncoder().encode(s);

export function cat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const box = (type: string, ...parts: Uint8Array[]) => { const body = cat(parts); return cat([u32(8 + body.length), fourcc(type), body]); };
/** 大きさ 1＋64 ビットの大きさの箱 */
export const largeBox = (type: string, ...parts: Uint8Array[]) => { const body = cat(parts); return cat([u32(1), fourcc(type), u64(16 + body.length), body]); };
export const fullBox = (type: string, version: number, flags: number, ...parts: Uint8Array[]) =>
  box(type, new Uint8Array([version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]), ...parts);

export const ftyp = (brand = "isom") => box("ftyp", fourcc(brand), u32(0x200), fourcc(brand), fourcc("mp41"));

/** 作成・更新の時刻を持つ見出し（版 0 は 4 バイト、版 1 は 8 バイト）。後ろの欄は 0 で埋める */
export function header(type: "mvhd" | "tkhd" | "mdhd", version: 0 | 1, created: number, modified: number): Uint8Array {
  const t = version === 1 ? cat([u64(created), u64(modified)]) : cat([u32(created), u32(modified)]);
  const rest = { mvhd: 80, tkhd: 60, mdhd: 8 }[type] + (version === 1 ? 4 : 0);
  return fullBox(type, version, 0, t, new Uint8Array(rest));
}

/** udta の字の項目（大きさ 2 バイト＋言語 2 バイト＋字） */
export const udtaText = (type: string, text: string) => { const s = utf8(text); return box(type, u16(s.length), u16(0x15c7), s); };

export const hdlr = (handler: string) => fullBox("hdlr", 0, 0, u32(0), fourcc(handler), new Uint8Array(12), new Uint8Array([0]));

/** QuickTime の meta（版とフラグの無い形）：hdlr(mdta)・keys・ilst（字の値） */
export function qtMeta(items: Array<[string, string] | [string, string, string]>): Uint8Array {
  // 3 つ目は鍵の名前空間（既定は mdta。udta なら名前は 4 字の種類）
  const name = (k: string, ns: string) => (ns === "udta" ? fourcc(k) : utf8(k));
  const keys = fullBox("keys", 0, 0, u32(items.length), ...items.map(([k, , ns = "mdta"]) => cat([u32(8 + name(k, ns).length), fourcc(ns), name(k, ns)])));
  const ilst = box("ilst", ...items.map(([, v], i) => {
    const data = box("data", u32(1), u32(0), utf8(v));
    return cat([u32(8 + data.length), u32(i + 1), data]);
  }));
  return box("meta", hdlr("mdta"), keys, ilst);
}

/** stsd の 1 つの項目（予約 6 バイト＋参照の番号） */
export const stsd = (entry: string) => fullBox("stsd", 0, 0, u32(1), box(entry, new Uint8Array(6), u16(1)));

export function trak(opts: { handler?: string; entry?: string; created?: number; version?: 0 | 1; udta?: Uint8Array[] } = {}): Uint8Array {
  const v = opts.version ?? 0;
  const t = opts.created ?? 0;
  return box("trak",
    header("tkhd", v, t, t),
    box("mdia", header("mdhd", v, t, t), hdlr(opts.handler ?? "vide"), box("minf", box("stbl", stsd(opts.entry ?? "avc1"), fullBox("stco", 0, 0, u32(0))))),
    ...(opts.udta ? [box("udta", ...opts.udta)] : []));
}

/** XMP の入った uuid の箱（UUID は一般に使われる値。見分けは中身で行う） */
export const XMP_UUID = new Uint8Array([0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac]);
export const xmpUuid = (xml: string) => box("uuid", XMP_UUID, utf8(xml));
export const xmpPacket = (inner: string) => `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">${inner}</x:xmpmeta><?xpacket end="w"?>`;

export type Mp4Opts = {
  created?: number;
  version?: 0 | 1;
  moovUdta?: Uint8Array[];
  meta?: Array<[string, string] | [string, string, string]>;
  traks?: Uint8Array[];
  top?: Uint8Array[];
  mdat?: Uint8Array;
  moovAfterMdat?: boolean;
  largeMdat?: boolean;
  noFtyp?: boolean;
};

export function buildMp4(o: Mp4Opts = {}): Uint8Array {
  const t = o.created ?? 0;
  const v = o.version ?? 0;
  const moov = box("moov", header("mvhd", v, t, t), ...(o.traks ?? [trak({ created: t, version: v })]),
    ...(o.moovUdta ? [box("udta", ...o.moovUdta)] : []), ...(o.meta ? [qtMeta(o.meta)] : []));
  const data = o.mdat ?? utf8("FAKE-VIDEO-DATA-0123456789");
  const mdat = o.largeMdat ? largeBox("mdat", data) : box("mdat", data);
  const head = o.noFtyp ? [box("wide")] : [ftyp(o.noFtyp ? "qt  " : "isom")];
  return cat([...head, ...(o.moovAfterMdat ? [mdat, moov] : [moov, mdat]), ...(o.top ?? [])]);
}
