// SPDX-License-Identifier: AGPL-3.0-only
import type { FormatHandler } from "../handler.ts";
import { HandlerError } from "../handler.ts";
import { detectJpegAll } from "./detect.ts";
import { sanitizeJpeg } from "./sanitize.ts";
import { verifyJpeg } from "./scan.ts";
import { JpegError, parseJpeg } from "./segments.ts";
import { tiffTexts, utf8, utf8OrSjis, type TextItem } from "../meta-text.ts";
import { ja } from "../../strings/ja.ts";

const IMAGE_CHANGED = ja.errors.imageChanged;

export const jpegHandler: FormatHandler = {
  format: "jpeg",
  /** 拡張子ではなく中身の頭（FF D8 FF）で見分ける */
  accepts(_name, head) {
    return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  },
  keepable: () => true,
  async inspect(bytes) {
    try {
      const r = detectJpegAll(bytes);
      return { findings: r.findings, notChecked: [], thumbnails: r.thumbnails };
    } catch (e) {
      if (e instanceof JpegError) throw new HandlerError("unreadable");
      throw e;
    }
  },
  async tidy(bytes, removeTypes, opts) {
    let out: Uint8Array;
    try {
      out = sanitizeJpeg(bytes, { remove: removeTypes, keepOrientation: opts.keepOrientation });
    } catch (e) {
      if (e instanceof JpegError) throw new HandlerError("unreadable");
      throw e;
    }
    const v = verifyJpeg(bytes, out, removeTypes);
    // 画素の部分が変わっていたら、整え方に誤りがある。保存させない
    if (!v.imageSame) throw new HandlerError("unreadable", IMAGE_CHANGED);
    return { bytes: out, counts: v.counts, notChecked: [], notDone: [] };
  },
  async texts(bytes) {
    const items: TextItem[] = [];
    let segs;
    try {
      segs = parseJpeg(bytes);
    } catch {
      return { items, pii: true };
    }
    for (const s of segs) {
      const p = bytes.subarray(s.payloadStart, s.end);
      if (s.kind === "com") items.push({ where: "コメント（COM）", text: utf8OrSjis(p) });
      else if (s.kind === "app1_xmp") items.push({ where: "XMP（APP1）", text: utf8(p) });
      else if (s.kind === "app13_iptc") items.push({ where: "IPTC（APP13）", text: utf8(p) });
      else if (s.kind === "app_other") items.push({ where: `APP${s.marker - 0xe0}`, text: utf8(p) });
      else if (s.kind === "app1_exif") items.push(...tiffTexts(p.subarray(6), "Exif"));
    }
    return { items: items.filter((i) => i.text), pii: true };
  },
};
