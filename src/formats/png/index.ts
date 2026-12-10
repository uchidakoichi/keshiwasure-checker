// SPDX-License-Identifier: AGPL-3.0-only
import { ja } from "../../strings/ja.ts";
import { HandlerError, type FormatHandler } from "../handler.ts";
import { PNG_SIG, PngError } from "./chunks.ts";
import { detectPng } from "./detect.ts";
import { sanitizePng } from "./sanitize.ts";
import { verifyPng } from "./scan.ts";
import { parsePng } from "./chunks.ts";
import { inflateLimited, MAX_INFLATE, MAX_INFLATE_FIELDS, latin1, tiffTexts, utf8, utf8OrLatin1, type TextItem } from "../meta-text.ts";
import type { NotChecked } from "../../common/types.ts";

const guard = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof PngError) throw new HandlerError("unreadable");
    throw e;
  }
};

export const pngHandler: FormatHandler = {
  format: "png",
  accepts: (_name, head) => head.length >= 8 && PNG_SIG.every((x, i) => head[i] === x),
  keepable: () => true,
  inspect: async (bytes) => ({ findings: guard(() => detectPng(bytes)), notChecked: [] }),
  async tidy(bytes, removeTypes, opts) {
    const out = guard(() => sanitizePng(bytes, { remove: removeTypes, keepOrientation: opts.keepOrientation }));
    const v = verifyPng(bytes, out, removeTypes);
    if (!v.imageSame) throw new HandlerError("unreadable", ja.errors.imageChanged);
    return { bytes: out, counts: v.counts, notChecked: [], notDone: [] };
  },
  async texts(bytes) {
    const items: TextItem[] = [];
    const notChecked: NotChecked[] = [];
    let chunks;
    try {
      chunks = parsePng(bytes);
    } catch {
      return { items, pii: true };
    }
    // 解く大きさと欄の数は、ファイル全体で数える。超えたら残りの圧縮された欄は解かず、1 度だけ知らせる
    let budget = MAX_INFLATE;
    let fields = 0;
    let stopped = false;
    const tooBig = () => {
      if (!stopped) notChecked.push({ typeId: "C1", label: "個人情報らしい字", reason: "圧縮された文字の欄が、解くと大きすぎるか多すぎるため、調べていない欄があります。" });
      stopped = true;
    };
    const inflate = async (data: Uint8Array) => {
      if (stopped || ++fields > MAX_INFLATE_FIELDS) return null;
      const t = await inflateLimited(data, budget);
      if (t) budget -= t.length;
      return t;
    };
    for (const c of chunks) {
      const d = bytes.subarray(c.dataStart, c.dataEnd);
      const z = d.indexOf(0);
      if (c.type === "tEXt" && z >= 0) items.push({ where: "文字の欄（tEXt）", text: `${latin1(d.subarray(0, z))}\n${utf8OrLatin1(d.subarray(z + 1))}` });
      else if (c.type === "zTXt" && z >= 0) {
        // キーワード\0・圧縮の方式（1 バイト）・圧縮した字（W3C PNG 11.3.3.3）
        const t = await inflate(d.subarray(z + 2));
        if (t) items.push({ where: "文字の欄（zTXt）", text: `${latin1(d.subarray(0, z))}\n${utf8OrLatin1(t)}` });
        else tooBig();
      } else if (c.type === "iTXt" && z >= 0) {
        // キーワード\0・圧縮の印・方式・言語\0・訳したキーワード\0・字（W3C PNG 11.3.3.4）
        const compressed = d[z + 1] === 1;
        const lang = d.indexOf(0, z + 3);
        const trans = lang >= 0 ? d.indexOf(0, lang + 1) : -1;
        if (trans < 0) continue;
        const body = d.subarray(trans + 1);
        const t = compressed ? await inflate(body) : body;
        if (t) items.push({ where: "文字の欄（iTXt）", text: `${latin1(d.subarray(0, z))}\n${utf8(d.subarray(lang + 1, trans))}\n${utf8(t)}` });
        else tooBig();
      } else if (c.type === "eXIf") items.push(...tiffTexts(d, "Exif（eXIf）"));
    }
    return { items: items.filter((i) => i.text), pii: true, notChecked };
  },
};
