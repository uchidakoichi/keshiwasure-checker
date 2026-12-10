// SPDX-License-Identifier: AGPL-3.0-only
// MP4・MOV の型 V1〜V5 を見つけ、整えるときの直し（Patch）を作る（設計 §5.6。置き場所は docs/types-mp4.md）。
import { shown } from "../../common/shown.ts";
import type { Finding } from "../../common/types.ts";
import type { TextItem } from "../meta-text.ts";
import { freeBox, walk, type Box, type Loaded, type Patch } from "./boxes.ts";

/** 見つけた所。patch は整えるときの直し、values は読み直しで残りを探す字（外した値） */
export type Hit = { finding: Finding; patches: Patch[]; values: Uint8Array[] };

/** udta・ilst の項目の種類と型 */
const ITEM_TYPES: Record<string, "V1" | "V2"> = { "©xyz": "V1", loci: "V1", "©mak": "V2", "©mod": "V2", "©swr": "V2", "©day": "V2", "©too": "V2",
  // 作者・アーティスト（人の名前。ローマ字の名前は個人情報らしい字の検査で見つからないので、必ず外す型に入れる）
  "©aut": "V2", "©ART": "V2", auth: "V2" };
/**
 * QuickTime の meta の鍵（com.apple.quicktime. の後ろ）と型。接頭辞の無い名前（ffmpeg の use_metadata_tags が書く
 * creation_time・encoder・location など）も同じ表で見る
 */
const KEY_TYPES: Record<string, "V1" | "V2"> = {
  "location.ISO6709": "V1", location: "V1", make: "V2", model: "V2", software: "V2", creationdate: "V2", creation_time: "V2", encoder: "V2", author: "V2", artist: "V2",
};
const KEY_PREFIX = "com.apple.quicktime.";
/** 3GPP の字の箱（版とフラグ・言語 2 バイト・字\0）。ffmpeg などが MP4 の udta に書く */
const GPP_TEXT = new Set(["titl", "dscp", "cprt", "perf", "auth", "gnre", "albm"]);
/** 位置の記録のトラックの、stsd の項目 */
const TIMED_META = new Set(["mebx", "camm", "gpmd"]);
/** 位置を表す鍵の頭（Apple「QuickTime metadata keys」の location.name・location.note・direction.facing など） */
const isLocationKey = (k: string) => k.startsWith("location") || k.startsWith("direction");
export const XMP_MARKS = ["<x:xmpmeta", "<x:xapmeta", "<?xpacket"].map((s) => new TextEncoder().encode(s));

const be32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const latin = (b: Uint8Array) => String.fromCharCode(...b);
const utf8 = (b: Uint8Array) => new TextDecoder().decode(b);
const nonZero = (b: Uint8Array) => b.some((x) => x !== 0);
const zeros = (at: number, n: number): Patch => ({ at, bytes: new Uint8Array(n) });
const preview = (v: Uint8Array) => {
  const s = utf8(v).replace(/\0/g, "").trim();
  return s ? shown(s) : undefined;
};

export function indexOf(hay: Uint8Array, needle: Uint8Array, from = 0): number {
  if (needle.length === 0) return -1;
  const first = needle[0]!;
  for (let i = hay.indexOf(first, from); i >= 0 && i + needle.length <= hay.length; i = hay.indexOf(first, i + 1)) {
    let ok = true;
    for (let j = 1; j < needle.length; j++) if (hay[i + j] !== needle[j]) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}

/** udta の字の項目（大きさ 2 バイト＋言語 2 バイト＋字 の並び。Apple「User data atoms」）の字の部分 */
function udtaStrings(b: Uint8Array, headerSize: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let at = headerSize;
  while (at + 4 <= b.length) {
    const n = (b[at]! << 8) | b[at + 1]!;
    if (at + 4 + n > b.length) break;
    out.push(b.subarray(at + 4, at + 4 + n));
    at += 4 + n;
  }
  // 形が違う（data の箱を持つ形など）ときは、見出しの後ろ全部を値とみなす
  return out.length ? out : [b.subarray(headerSize)];
}

type Key = { ns: string; name: string };

/** meta の keys の名前空間と名前（番号は 1 から。Apple「Metadata」。名前空間 udta の名前は 4 字の種類） */
function keyNames(meta: Box, bytesOf: Loaded["bytesOf"]): Key[] | null {
  const keys = meta.children?.find((c) => c.type === "keys");
  if (!keys) return null;
  const b = bytesOf(keys);
  const names: Key[] = [];
  let at = keys.headerSize + 8;
  const n = be32(b, keys.headerSize + 4);
  for (let i = 0; i < n && at + 8 <= b.length; i++) {
    const size = be32(b, at);
    if (size < 8 || at + size > b.length) break;
    const ns = latin(b.subarray(at + 4, at + 8));
    const raw = b.subarray(at + 8, at + size);
    names.push({ ns, name: ns === "udta" ? latin(raw).replace(/\xa9/g, "©") : utf8(raw) });
    at += size;
  }
  return names;
}

/** ilst の項目の data の値（型 4 バイト＋ロケール 4 バイトの後ろ）：ファイルの中の位置と中身 */
function dataValues(item: Box, bytesOf: Loaded["bytesOf"]): Array<{ at: number; value: Uint8Array; type: number }> {
  return (item.children ?? []).filter((c) => c.type === "data" && c.size >= c.headerSize + 8).map((d) => {
    const b = bytesOf(d);
    return { at: d.start + d.headerSize + 8, value: b.subarray(d.headerSize + 8), type: be32(b, d.headerSize) & 0xffffff };
  });
}

/** 鍵の種類（V1・V2）と、画面に出す名前 */
function keyType(k: Key | undefined): { t?: "V1" | "V2"; label: string } {
  if (!k) return { label: "?" };
  if (k.ns === "udta") return { t: Object.hasOwn(ITEM_TYPES, k.name) ? ITEM_TYPES[k.name] : undefined, label: k.name };
  const label = k.name.startsWith(KEY_PREFIX) ? k.name.slice(KEY_PREFIX.length) : k.name;
  return { t: Object.hasOwn(KEY_TYPES, label) ? KEY_TYPES[label] : isLocationKey(label) ? "V1" : undefined, label };
}

/** トラックの hdlr の種類と、stsd の項目の種類 */
function trackKinds(trak: Box, bytesOf: Loaded["bytesOf"]): { handler: string; entries: string[] } {
  let handler = "";
  const entries: string[] = [];
  for (const { box, path } of walk(trak.children ?? [])) {
    if (box.type === "hdlr" && path.at(-2) === "mdia") {
      const b = bytesOf(box);
      if (b.length >= box.headerSize + 12) handler = latin(b.subarray(box.headerSize + 8, box.headerSize + 12));
    } else if (path.at(-2) === "stsd") entries.push(box.type);
  }
  return { handler, entries };
}

/** 見出しの作成・更新の時刻の位置（版 0 は 4 バイトずつ、版 1 は 8 バイトずつ） */
function timeRange(b: Box, bytes: Uint8Array): { at: number; len: number } | null {
  const v = bytes[b.headerSize];
  const len = v === 0 ? 8 : v === 1 ? 16 : 0;
  if (!len || b.headerSize + 4 + len > bytes.length) return null;
  return { at: b.headerSize + 4, len };
}

export function detectMp4(loaded: Loaded): Hit[] {
  const { tree, bytesOf } = loaded;
  const hits: Hit[] = [];
  const add = (typeId: string, severity: Finding["severity"], action: Finding["action"], where: string, patches: Patch[], values: Uint8Array[]) => {
    const p = values.map(preview).find(Boolean);
    hits.push({ finding: { format: "mp4", typeId, severity, action, where, ...(p ? { preview: p } : {}) }, patches, values });
  };
  const severityOf = (t: "V1" | "V2") => (t === "V1" ? "high" : "check");
  const times: Patch[] = [];
  let timeBoxes = 0;

  for (const { box, path } of walk(tree)) {
    const parent = path.at(-2);
    const inMoof = path.includes("moof");
    if (parent === "udta" && Object.hasOwn(ITEM_TYPES, box.type)) {
      const t = ITEM_TYPES[box.type]!;
      // loci（3GPP）は数で位置を持つので、字の値は無い
      // auth（3GPP）は版とフラグ・言語 2 バイトの後ろが名前
      const values = box.type === "loci" ? [] : box.type === "auth" ? [bytesOf(box).subarray(box.headerSize + 6)] : udtaStrings(bytesOf(box), box.headerSize);
      add(t, severityOf(t), "remove", `動画の情報（udta の ${box.type}）`, [freeBox(box)], values);
    } else if (box.type === "XMP_") {
      add("V3", "check", "remove", "XMP（XMP_ の箱）", [freeBox(box)], []);
    } else if (box.type === "uuid" || box.type === "xml ") {
      // ISO の meta の xml は、meta の中の箱なので free にしてよい（free は meta の箱と箱の間に置ける）
      const b = bytesOf(box);
      if (XMP_MARKS.some((m) => indexOf(b, m) >= 0)) add("V3", "check", "remove", `XMP（${box.type.trim()} の箱）`, [freeBox(box)], []);
    } else if (box.type === "meta" && box.children) {
      const ilst = box.children.find((c) => c.type === "ilst");
      const names = keyNames(box, bytesOf);
      for (const item of ilst?.children ?? []) {
        let t: "V1" | "V2" | undefined;
        let label: string;
        if (names) {
          ({ t, label } = keyType(names[be32(bytesOf(item), 4) - 1]));
        } else {
          t = Object.hasOwn(ITEM_TYPES, item.type) ? ITEM_TYPES[item.type] : undefined;
          label = item.type;
        }
        if (!t) continue;
        // ilst の中には free を置けない（Apple「Extensibility」）ので、値の部分を 0 で埋める
        const vals = dataValues(item, bytesOf).filter((d) => nonZero(d.value));
        if (vals.length) add(t, severityOf(t), "remove", `動画の情報（meta の ${label}）`, vals.map((d) => zeros(d.at, d.value.length)), vals.map((d) => d.value));
      }
    } else if ((box.type === "mvhd" || box.type === "tkhd" || box.type === "mdhd") && !inMoof) {
      const b = bytesOf(box);
      const r = timeRange(box, b);
      if (r && nonZero(b.subarray(r.at, r.at + r.len))) {
        times.push(zeros(box.start + r.at, r.len));
        timeBoxes++;
      }
    } else if (box.type === "trak") {
      // 時間つきのメタデータ（hdlr が meta）のトラックは、項目の種類を問わず確認に出す（多めに出す側に倒す）
      const k = trackKinds(box, bytesOf);
      if (k.handler === "meta" || k.entries.some((e) => TIMED_META.has(e))) add("V5", "high", "review", `位置などを記録するトラック（${k.entries.join("・") || k.handler}）`, [], []);
    }
  }
  if (timeBoxes) add("V4", "info", "remove", `動画とトラックの見出しの日時（${timeBoxes} か所）`, times, []);
  return hits;
}

/** 共通の検査にかける字：udta の © の字の項目と、meta の ilst の字の値（型 1＝UTF-8） */
export function mp4Texts(loaded: Loaded): TextItem[] {
  const { tree, bytesOf } = loaded;
  const items: TextItem[] = [];
  for (const { box, path } of walk(tree)) {
    if (path.at(-2) === "udta" && box.type.startsWith("©")) {
      for (const s of udtaStrings(bytesOf(box), box.headerSize)) items.push({ where: `動画の情報（${box.type}）`, text: utf8(s).replace(/\0/g, "") });
    } else if (path.at(-2) === "udta" && GPP_TEXT.has(box.type)) {
      items.push({ where: `動画の情報（${box.type}）`, text: utf8(bytesOf(box).subarray(box.headerSize + 6)).replace(/\0/g, "\n") });
    } else if (box.type === "meta" && box.children) {
      const names = keyNames(box, bytesOf);
      for (const item of box.children.find((c) => c.type === "ilst")?.children ?? []) {
        const label = names ? (names[be32(bytesOf(item), 4) - 1]?.name ?? "?") : latin(bytesOf(item).subarray(4, 8)).replace(/\xa9/g, "©");
        for (const d of dataValues(item, bytesOf)) if (d.type === 1) items.push({ where: `動画の情報（${label}）`, text: utf8(d.value).replace(/\0/g, "") });
      }
    }
  }
  return items.filter((i) => i.text.trim());
}
