// SPDX-License-Identifier: AGPL-3.0-only
// テスト用の ZIP を、ヘッダーの値を自由に決めて組み立てる（細工した ZIP を作るため）。
import { deflateSync } from "fflate";
import { crc32 } from "../../src/common/crc32.ts";

export type BuildItem = {
  /** 文字なら UTF-8 のバイトにする（flags にビット 11 を付けるかは呼ぶ側が決める） */
  name: string | Uint8Array;
  data?: Uint8Array;
  flags?: number;
  extra?: Uint8Array;
  comment?: Uint8Array;
  method?: 0 | 8;
  /** 目録に書く展開後の大きさ（嘘の値を書くとき） */
  declaredUsize?: number;
  /** 目録に書く CRC（嘘の値を書くとき） */
  crc?: number;
  dosTime?: number;
  dosDate?: number;
  /** データの後ろにデータ記述子（署名付き 16 バイト）を置く */
  descriptor?: boolean;
  /** データの後ろに置く任意のバイト（データ記述子に見せかけたものなど） */
  after?: Uint8Array;
};

const le16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff];
const le32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const enc = (s: string) => new TextEncoder().encode(s);

export function buildZip(items: BuildItem[], comment = "", opts: { zip64Marker?: boolean; cdPad?: Uint8Array } = {}): Uint8Array {
  const chunks: number[] = [];
  const central: number[] = [];
  for (const it of items) {
    const name = typeof it.name === "string" ? enc(it.name) : it.name;
    const data = it.data ?? new Uint8Array(0);
    const method = it.method ?? 8;
    const comp = method === 8 ? deflateSync(data) : data;
    const crc = it.crc ?? crc32(data);
    const usize = it.declaredUsize ?? data.length;
    const extra = it.extra ?? new Uint8Array(0);
    const fc = it.comment ?? new Uint8Array(0);
    const flags = it.flags ?? 0;
    const time = it.dosTime ?? 0x6000; // 12:00:00
    const date = it.dosDate ?? 0x5b86; // 2025-12-06
    const offset = chunks.length;
    chunks.push(...le32(0x04034b50), ...le16(20), ...le16(flags), ...le16(method), ...le16(time), ...le16(date),
      ...le32(crc), ...le32(comp.length), ...le32(usize), ...le16(name.length), ...le16(extra.length), ...name, ...extra, ...comp);
    if (it.after) chunks.push(...it.after);
    if (it.descriptor) chunks.push(...le32(0x08074b50), ...le32(crc), ...le32(comp.length), ...le32(usize));
    central.push(...le32(0x02014b50), ...le16(20), ...le16(20), ...le16(flags), ...le16(method), ...le16(time), ...le16(date),
      ...le32(crc), ...le32(comp.length), ...le32(usize), ...le16(name.length), ...le16(extra.length), ...le16(fc.length),
      ...le16(0), ...le16(0), ...le32(0), ...le32(offset), ...name, ...extra, ...fc);
  }
  const cdOffset = chunks.length;
  if (opts.cdPad) central.push(...opts.cdPad);
  const c = enc(comment);
  const count = opts.zip64Marker ? 0xffff : items.length;
  return new Uint8Array([...chunks, ...central, ...le32(0x06054b50), ...le16(0), ...le16(0), ...le16(count), ...le16(count),
    ...le32(central.length), ...le32(cdOffset), ...le16(c.length), ...c]);
}

/** 付加の欄を 1 つ作る（Header ID＋Data Size＋中身。APPNOTE 4.5.1） */
export const extraField = (id: number, data: number[] | Uint8Array) => new Uint8Array([...le16(id), ...le16(data.length), ...data]);

/** Info-ZIP Unicode Path（0x7075。APPNOTE 4.6.9） */
export function unicodePath(rawName: Uint8Array, utf8Name: string): Uint8Array {
  return extraField(0x7075, [1, ...le32(crc32(rawName)), ...enc(utf8Name)]);
}

/** 「日本語.txt」の Shift_JIS のバイト（テスト用の決まった値） */
export const SJIS_NIHONGO_TXT = new Uint8Array([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x2e, 0x74, 0x78, 0x74]);
