// SPDX-License-Identifier: AGPL-3.0-only
// MP4・MOV（設計 §5.6）。大きなファイルの入口（big）で、全体を読まずに調べて整える。
// 整えるときは、外す箱を同じ大きさの free にするか値を 0 で埋めるだけで、ファイルの大きさと mdat（映像・音）は変えない。
import type { NotChecked, TypeCount } from "../../common/types.ts";
import { ja } from "../../strings/ja.ts";
import { HandlerError, type BigHandler, type FormatHandler } from "../handler.ts";
import { applyPatches, isLoaded, loadBoxes, Mp4Error, readTopLevel, walk, type Box, type Loaded } from "./boxes.ts";
import { detectMp4, indexOf, mp4Texts, XMP_MARKS } from "./detect.ts";

const EXT = /\.(mp4|m4v|mov)$/i;
const HEAD_TYPES = new Set(["ftyp", "moov", "mdat", "wide", "free", "skip"]);
/** 読み直しで残りを探す値の、いちばん短い長さ（バイト。自分で決めた値。短いと見本表の数と偶然一致する） */
const MIN_VALUE = 4;

async function load(blob: Blob): Promise<{ top: Box[]; loaded: Loaded }> {
  try {
    const top = await readTopLevel(blob);
    return { top, loaded: await loadBoxes(blob, top) };
  } catch (e) {
    if (e instanceof Mp4Error) throw new HandlerError("unreadable", e.code === "tooBig" ? ja.errors.mp4.tooBig : undefined);
    throw e;
  }
}

/** 残り探し：mdat と大きな空きを除く最上位の箱（小さな free・skip も含む）の中で、外した値を探す（見本表 stbl の中は数の並びなので除く） */
function valueLeft(loaded: Loaded, values: Uint8Array[]): boolean {
  const needles = values.filter((v) => v.length >= MIN_VALUE && v.some((x) => x !== 0));
  if (!needles.length) return false;
  const skip = [...walk(loaded.tree)].filter((w) => w.box.type === "stbl").map((w) => w.box);
  for (const t of loaded.tree) {
    if (!isLoaded(t)) continue;
    const b = loaded.bytesOf(t);
    for (const n of needles) {
      for (let at = indexOf(b, n); at >= 0; at = indexOf(b, n, at + 1)) {
        const pos = t.start + at;
        if (!skip.some((s) => pos >= s.start && pos < s.start + s.size)) return true;
      }
    }
  }
  return false;
}

/** ISO 6709 の形（+35.68+139.76 など）。知らない所に残った位置を見つけるための網（自分で決めた形） */
const ISO6709 = /[+-]\d{2}(?:\.\d+)?[+-]\d{3}(?:\.\d+)?/;

/** 見本表（stbl）を除いた、読んだ箱のバイトの切れ端 */
function* scanRanges(loaded: Loaded): Generator<Uint8Array> {
  const skip = [...walk(loaded.tree)].filter((w) => w.box.type === "stbl").map((w) => w.box).sort((a, b) => a.start - b.start);
  for (const t of loaded.tree) {
    if (!isLoaded(t)) continue;
    const b = loaded.bytesOf(t);
    let at = t.start;
    for (const s of skip.filter((x) => x.start >= t.start && x.start < t.start + t.size)) {
      if (s.start > at) yield b.subarray(at - t.start, s.start - t.start);
      at = Math.max(at, s.start + s.size);
    }
    if (at < t.start + t.size) yield b.subarray(at - t.start);
  }
}

/** 網：検出の外に、位置らしい字・XMP の印が残っていないか */
function signals(loaded: Loaded): { loc: boolean; xmp: boolean } {
  let loc = false;
  let xmp = false;
  for (const r of scanRanges(loaded)) {
    if (!loc && ISO6709.test(latin1(r))) loc = true;
    if (!xmp && XMP_MARKS.some((m) => indexOf(r, m) >= 0)) xmp = true;
  }
  return { loc, xmp };
}
const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

const mdats = (top: Box[]) => top.filter((b) => b.type === "mdat").map((b) => `${b.start}:${b.size}`).join(",");

const big: BigHandler = {
  async inspect(blob) {
    const { loaded } = await load(blob);
    const hits = detectMp4(loaded);
    // 見つけた所をすべて外したと仮定して網にかけ、それでも残る位置・XMP は「調べられなかった」に出す（「0 件」と言わない）
    const rest = signals((await load(applyPatches(blob, hits.flatMap((h) => h.patches)))).loaded);
    const notChecked: NotChecked[] = [];
    if (rest.loc) notChecked.push({ typeId: "V1", label: ja.types.V1!.name, reason: ja.errors.mp4.locationUnknown });
    if (rest.xmp) notChecked.push({ typeId: "V3", label: ja.types.V3!.name, reason: ja.errors.mp4.xmpUnknown });
    return { findings: hits.map((h) => h.finding), notChecked };
  },
  async tidy(blob, removeTypes) {
    const { top, loaded } = await load(blob);
    const hits = detectMp4(loaded);
    const chosen = hits.filter((h) => h.finding.action === "remove" && removeTypes.has(h.finding.typeId));
    const patches = chosen.flatMap((h) => h.patches);
    // 直しはどれも mdat の外（mdat は読んでいないので、直しは読んだ箱の中にしかできない）
    const inMdat = top.filter((b) => b.type === "mdat").some((m) => patches.some((p) => p.at < m.start + m.size && p.at + p.bytes.length > m.start));
    if (inMdat) throw new HandlerError("unreadable", ja.errors.mp4.rereadFailed);
    const out = applyPatches(blob, patches);

    // 読み直し：初めから読み、数え直す。大きさと mdat の位置・大きさが同じで、外した値が残っていないこと
    const again = await load(out).catch(() => {
      throw new HandlerError("unreadable", ja.errors.mp4.rereadFailed);
    });
    if (out.size !== blob.size || mdats(again.top) !== mdats(top)) throw new HandlerError("unreadable", ja.errors.mp4.rereadFailed);
    if (valueLeft(again.loaded, chosen.flatMap((h) => h.values))) throw new HandlerError("unreadable", ja.errors.valuesLeft);
    const after = detectMp4(again.loaded);
    // 網：外す型（または見つからなかった型）について、位置らしい字・XMP の印が残っていれば保存させない
    const net = signals(again.loaded);
    const removing = (id: string) => removeTypes.has(id) || !hits.some((h) => h.finding.typeId === id);
    if ((net.loc && removing("V1")) || (net.xmp && removing("V3"))) throw new HandlerError("unreadable", ja.errors.valuesLeft);
    const counts: TypeCount[] = [];
    for (const id of [...new Set(hits.map((h) => h.finding.typeId))]) {
      const action = hits.find((h) => h.finding.typeId === id)!.finding.action;
      counts.push({
        typeId: id,
        before: hits.filter((h) => h.finding.typeId === id).length,
        after: after.filter((h) => h.finding.typeId === id).length,
        action,
        kept: action === "remove" && !removeTypes.has(id),
      });
    }
    return { blob: out, counts, notChecked: [], notDone: [] };
  },
  async texts(blob) {
    const { loaded } = await load(blob);
    return { items: mp4Texts(loaded), pii: true };
  },
};

const toBlob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]);

export const mp4Handler: FormatHandler = {
  format: "mp4",
  accepts: (name, head) => EXT.test(name) && head.length >= 8 && HEAD_TYPES.has(String.fromCharCode(...head.subarray(4, 8))),
  keepable: (f) => f.action === "remove",
  big,
  // ZIP の中などのバイトの入口：Blob にして大きなファイルの入口を使う
  inspect: (bytes, ctx) => big.inspect(toBlob(bytes), ctx),
  async tidy(bytes, removeTypes, opts) {
    const { blob, ...rest } = await big.tidy(toBlob(bytes), removeTypes, opts);
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ...rest };
  },
  texts: (bytes) => big.texts!(toBlob(bytes)),
};
