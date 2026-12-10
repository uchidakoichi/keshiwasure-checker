// SPDX-License-Identifier: AGPL-3.0-only
// 画面から切り離した流れ：見つける → 整える → 読み直す。形式ごとの処理は FormatHandler（src/formats/handler.ts）。
import { sha256Of } from "../common/hash.ts";
import type { Finding, Format, NotChecked, TypeCount } from "../common/types.ts";
import { inspectBig, inspectBytes, judgeOk, nameHits, outputName, tidyBig, tidyBytes } from "../formats/inspect-core.ts";
import { HandlerError, type CheckedType, type FormatHandler } from "../formats/handler.ts";
import { HANDLERS } from "../formats/handlers.ts";
import { DEFAULT_RULES, type TextRules } from "../common/textcheck.ts";

export type FileError = "unsupported" | "unreadable" | "timeout" | "ambiguous";

export type FileState = {
  name: string;
  format?: Format;
  /** ファイルの中身。大きなファイルの入口（動画）では持たず、blob を持つ */
  bytes?: Uint8Array;
  blob?: Blob;
  sha256: string;
  findings: Finding[];
  /** ファイルの中の縮小画像（画面で本体と並べて見せる） */
  thumbnails?: Uint8Array[];
  /** ページの数（TIFF） */
  pages?: number;
  /** 調べられなかった型。これがあるファイルには「見つかりませんでした」と言わない */
  notChecked: NotChecked[];
  /** 調べた型（PDF のルール。ほかの形式は src/app/checked.ts の表） */
  checked?: CheckedType[];
  /** 整える型（印の入っている型）。初期値は action が remove の型すべて */
  removeTypes: Set<string>;
  /** 印を外して残せる型。remove の型でここに無いものは、必ず整える */
  keepableTypes: Set<string>;
  /**
   * ok＝整える型がすべて読み直しに現れ、0 件になった。keptLeft＝印を外して残した型がある。
   * reviewLeft＝確認だけの型（人が見て直す所）が、整えたあとも残っている。
   * notDone＝整える処理が片付けられなかった所（あれば「0 件になりました」とは言わない）
   */
  result?: { bytes?: Uint8Array; blob?: Blob; sha256: string; counts: TypeCount[]; ok: boolean; keptLeft: boolean; reviewLeft: boolean; notChecked: NotChecked[]; notDone: string[] };
  error?: FileError;
  /** error のときに画面に出せる文（形式の処理が返したもの。無ければ決まった文） */
  errorMessage?: string;
  /** 整えるときに起きた error（調べた結果は残す） */
  tidyError?: FileError;
  tidyErrorMessage?: string;
  /** 調べたときの禁止語とパスの形（整えたあとの数え直しにも使う） */
  rules: TextRules;
  /** 保存の名前（画面で直せる。無ければ outputName(name)） */
  saveName?: string;
  /** 調べた・整えた時刻（Date.now()。確認の記録の「確認日時」） */
  checkedAt?: number;
  /** 整えたファイルを保存した時刻（終了のときに、保存していないファイルを数えるため） */
  savedAt?: number;
  /** 実際に保存した名前（まとめて保存の (2)、保存の窓で変えた名前。記録に出す） */
  savedAs?: string;
};

export { judgeOk, nameHits, outputName };

/**
 * input が Blob（置いたファイル）なら、頭だけを読んで形式を選ぶ。大きなファイルの入口（big）のある形式は
 * 全体を読まずに調べ、ほかは全体を読んでバイトの入口で調べる
 */
export async function inspectFile(name: string, input: Uint8Array | Blob, handlers: FormatHandler[] = HANDLERS, rules: TextRules = DEFAULT_RULES): Promise<FileState> {
  if (input instanceof Blob) {
    const head = new Uint8Array(await input.slice(0, 2048).arrayBuffer());
    const matched = handlers.filter((x) => x.accepts(name, head));
    // 当たる形式が無い・2 つ以上なら、全体を読まずに断る（数 GB の動画などでメモリを使い切らないため）
    if (matched.length !== 1) {
      return { name, blob: input, sha256: await sha256Of(input), findings: [], notChecked: [], removeTypes: new Set(), keepableTypes: new Set(), rules, checkedAt: Date.now(), error: matched.length ? "ambiguous" : "unsupported" };
    }
    const h = matched[0];
    if (h?.big) {
      const { error, errorMessage, ...rest } = await inspectBig(name, input, h, rules);
      const state: FileState = { name, blob: input, sha256: await sha256Of(input), ...rest, rules, checkedAt: Date.now() };
      return error ? { ...state, error, errorMessage } : state;
    }
    input = new Uint8Array(await input.arrayBuffer());
  }
  const bytes = input;
  const r = await inspectBytes(name, bytes, handlers, rules);
  const { error, errorMessage, ...rest } = r;
  const state: FileState = { name, bytes, sha256: await sha256Of(bytes), ...rest, rules, checkedAt: Date.now() };
  if (error) return { ...state, error, errorMessage };
  return state;
}

export async function tidyFile(s: FileState, keepOrientation: boolean, handlers: FormatHandler[] = HANDLERS): Promise<FileState> {
  if (!s.format || !handlers.some((h) => h.format === s.format)) return { ...s, tidyError: "unsupported" };
  try {
    const t = s.blob
      ? await tidyBig({ ...s, format: s.format, blob: s.blob }, keepOrientation, handlers)
      : await tidyBytes({ ...s, format: s.format, bytes: s.bytes! }, keepOrientation, handlers);
    const out = "blob" in t ? t.blob : t.bytes;
    const removeTypes = t.removeTypes;
    const keptLeft = t.counts.some((c) => c.kept && c.after > 0);
    const reviewLeft = t.counts.some((c) => (c.action === "review" && c.after > 0) || (c.reviewAfter ?? 0) > 0);
    // 整える型が読み直しで調べられなかったときは、「0 件」と言えないので ok にしない
    const unchecked = [...removeTypes].some((id) => t.notChecked.some((n) => n.typeId === id));
    return {
      ...s,
      removeTypes,
      checkedAt: Date.now(),
      // 整え直した結果は、まだ保存していない
      savedAt: undefined, savedAs: undefined,
      tidyError: undefined, tidyErrorMessage: undefined,
      result: { ...("blob" in t ? { blob: t.blob } : { bytes: t.bytes }), sha256: await sha256Of(out), counts: t.counts, ok: judgeOk(removeTypes, t.counts) && !unchecked, keptLeft, reviewLeft, notChecked: t.notChecked, notDone: t.notDone },
    };
  } catch (e) {
    if (e instanceof HandlerError) return { ...s, tidyError: e.code, tidyErrorMessage: e.userMessage || undefined };
    throw e;
  }
}

/** 保存の名前を直したとき、F1 の後の数と reviewLeft を数え直す（設計 §5.9） */
export function renameResult(s: FileState, name: string): void {
  s.saveName = name;
  const r = s.result;
  if (!r) return;
  const f1 = r.counts.find((c) => c.typeId === "F1");
  if (f1) f1.after = nameHits(name.trim() || outputName(s.name), s.rules);
  r.reviewLeft = r.counts.some((c) => (c.action === "review" && c.after > 0) || (c.reviewAfter ?? 0) > 0);
}

/**
 * 設定の「初めから印を外す」種類を、調べたファイルの印に当てる。印を外せる種類（keepableTypes）だけに効く。
 * JPEG の Exif の中の型のように別々には外せない型（group が同じ）は、まとまりの整える型が全部選ばれているときだけ外す
 * （一部だけ選ばれているときは、整えるほうに倒す）
 */
export function applyMarkDefaults(s: FileState, unchecked: Iterable<string>): void {
  const off = new Set(unchecked);
  if (off.size === 0 || s.result) return;
  for (const id of [...s.removeTypes]) {
    if (!off.has(id) || !s.keepableTypes.has(id)) continue;
    const g = s.format === "jpeg" ? s.findings.find((x) => x.typeId === id && x.group)?.group : undefined;
    if (g) {
      const ids = new Set(s.findings.filter((x) => x.group === g && x.action === "remove").map((x) => x.typeId));
      if (![...ids].every((x) => off.has(x) && s.keepableTypes.has(x))) continue;
      for (const x of ids) s.removeTypes.delete(x);
    } else {
      s.removeTypes.delete(id);
    }
  }
}
