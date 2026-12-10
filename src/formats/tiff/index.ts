// SPDX-License-Identifier: AGPL-3.0-only
import { ja } from "../../strings/ja.ts";
import { HandlerError, type FormatHandler } from "../handler.ts";
import { detectTiff, tiffPageCount } from "./detect.ts";
import { TiffError } from "./ifd.ts";
import { sanitizeTiff } from "./sanitize.ts";
import { leftoverRemovedValues, verifyTiff } from "./scan.ts";
import { tiffTexts } from "../meta-text.ts";

const guard = <T>(f: () => T): T => {
  try {
    return f();
  } catch (e) {
    if (e instanceof TiffError) throw new HandlerError("unreadable", e.code === "bigtiff" ? ja.errors.bigtiff : undefined);
    throw e;
  }
};

export const tiffHandler: FormatHandler = {
  format: "tiff",
  accepts: (_name, h) => h.length >= 4 && ((h[0] === 0x49 && h[1] === 0x49 && (h[2] === 42 || h[2] === 43) && h[3] === 0) || (h[0] === 0x4d && h[1] === 0x4d && h[2] === 0 && (h[3] === 42 || h[3] === 43))),
  keepable: () => true,
  inspect: async (bytes) => guard(() => ({ findings: detectTiff(bytes), notChecked: [], pages: tiffPageCount(bytes) })),
  async tidy(bytes, removeTypes) {
    const out = guard(() => sanitizeTiff(bytes, removeTypes));
    const v = verifyTiff(bytes, out, removeTypes);
    // 画像のデータか、ページ・縮小画像の数が変わっていたら、整え方に誤りがある。保存させない
    if (!v.imageSame || v.counts.some((c) => c.action === "review" && c.before !== c.after)) throw new HandlerError("unreadable", ja.errors.imageChanged);
    // 外した値の並びが、どこからも指されないバイトとして残っていたら保存させない
    const left = leftoverRemovedValues(bytes, out, removeTypes);
    if (left < 0) throw new HandlerError("unreadable", ja.errors.valuesUnverified);
    if (left > 0) throw new HandlerError("unreadable", ja.errors.valuesLeft);
    return { bytes: out, counts: v.counts, notChecked: [], notDone: [] };
  },
  texts: async (bytes) => ({ items: tiffTexts(bytes, "TIFF"), pii: true }),
};
