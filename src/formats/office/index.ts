// SPDX-License-Identifier: AGPL-3.0-only
// Office（.docx・.xlsx・.pptx）の処理の入口（設計 §5.2）。
//
// 見分け方：app は accepts に名前と頭の 2048 バイトしか渡さない。ZIP の頭からは Word・Excel・PowerPoint を
// 見分けられない（[Content_Types].xml が先頭にあるとは限らず、あっても圧縮されている）ので、
// 頭が ZIP（または OLE）で、拡張子がその形式のものを受け付け、中身の主な部品は inspect で確かめる。
// 中身が拡張子と違えば「読めない」とし、その理由を示す。
import { ja } from "../../strings/ja.ts";
import type { Format } from "../../common/types.ts";
import { HandlerError, type FormatHandler } from "../handler.ts";
import { detectCommon, isOle, isZip, officeTexts, openOffice, tidyCommon, verifyCommon, type OfficeKind, type Opened } from "./common.ts";
import { checkIntegrity } from "./package.ts";
import { detectExcel, tidyExcel, tidyNoteDrawings } from "./excel.ts";
import { detectPowerPoint, tidyPowerPoint } from "./powerpoint.ts";
import { detectWord, tidyWord } from "./word.ts";
import { OfficeError, writeZip } from "./zip.ts";

const EXT: Record<OfficeKind, RegExp> = {
  docx: /\.(docx|docm|dotx|dotm)$/i,
  xlsx: /\.(xlsx|xlsm|xltx|xltm)$/i,
  pptx: /\.(pptx|pptm|potx|potm|ppsx|ppsm)$/i,
};

function toHandlerError(e: unknown): never {
  if (e instanceof OfficeError) {
    const m = ja.errors.office;
    throw new HandlerError("unreadable", e.code === "unreadable" ? undefined : e.code === "imageChanged" ? ja.errors.imageChanged : m[e.code]);
  }
  throw e;
}

function guard<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    return toHandlerError(e);
  }
}

/** 共通の型（O）と、形式ごとの型（Word の W・Excel の X・PowerPoint の P） */
function detectAll(o: Opened) {
  const c = detectCommon(o);
  return { findings: [...c.findings, ...detectWord(o), ...detectExcel(o), ...detectPowerPoint(o)], notChecked: c.notChecked };
}

export function createOfficeHandler(kind: OfficeKind): FormatHandler {
  return {
    format: kind as Format,
    accepts: (name, head) => EXT[kind].test(name) && (isZip(head) || isOle(head)),
    keepable: () => true,
    async inspect(bytes) {
      return guard(() => detectAll(openOffice(bytes, kind)));
    },
    async tidy(bytes, removeTypes, opts) {
      return guard(() => {
        const o = openOffice(bytes, kind);
        const before = { parts: new Map(o.pkg.parts), findings: detectAll(o).findings, integrity: checkIntegrity(o.pkg) };
        const removed = { values: new Set<string>(), regions: [] as string[] };
        // メモの図は、コメントの部品を外す前に（シートからコメントへの関係で見つけるため）
        const notesNotDone = tidyNoteDrawings(o, removeTypes, removed);
        const t = tidyCommon(o, removeTypes, { keepOrientation: opts.keepOrientation }, removed);
        const formatNotDone = [...tidyWord(o, removeTypes, t.removed), ...tidyExcel(o, removeTypes, t.removed), ...tidyPowerPoint(o, removeTypes, t.removed)];
        const out = writeZip(o.pkg.parts);
        // 整えた ZIP を最初から読み直す
        const after = openOffice(out, kind);
        const v = verifyCommon(before, after, removeTypes, t.removed, (x) => detectAll(x).findings);
        if (v.broken.length > 0) throw new HandlerError("unreadable", ja.errors.office.broken);
        if (v.unverified) throw new HandlerError("unreadable", ja.errors.valuesUnverified);
        if (v.leftValues > 0) throw new HandlerError("unreadable", ja.errors.valuesLeft);
        return { bytes: out, counts: v.counts, notChecked: detectCommon(after).notChecked, notDone: [...notesNotDone, ...t.notDone, ...formatNotDone] };
      });
    },
    async texts(bytes) {
      try {
        return { items: officeTexts(openOffice(bytes, kind)), pii: true };
      } catch {
        return { items: [], pii: true };
      }
    },
  };
}

export const docxHandler = createOfficeHandler("docx");
export const xlsxHandler = createOfficeHandler("xlsx");
export const pptxHandler = createOfficeHandler("pptx");
