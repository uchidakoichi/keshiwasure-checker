// SPDX-License-Identifier: AGPL-3.0-only
// 見つける・整えるの流れ（形式の見分け・共通の検査 C1/C2・ファイル名 F1・外せる型）。
// 画面の流れ（src/app/app.ts）と、ZIP の中のファイル（src/formats/zip/）の両方から使う。
// 処理の一覧（handlers.ts）は読み込まない（ZIP の処理がここを使うので、輪にならないように引数で受ける）。
import type { Finding, Format, NotChecked, TypeCount } from "../common/types.ts";
import { checkText, DEFAULT_RULES, type TextRules } from "../common/textcheck.ts";
import { HandlerError, type CheckedType, type FormatHandler, type Tidied, type TidiedBlob } from "./handler.ts";
import type { TextsResult } from "./meta-text.ts";

export type InspectError = "unsupported" | "unreadable" | "timeout" | "ambiguous";

export type InspectedBytes = {
  format?: Format;
  error?: InspectError;
  errorMessage?: string;
  findings: Finding[];
  notChecked: NotChecked[];
  removeTypes: Set<string>;
  keepableTypes: Set<string>;
  thumbnails?: Uint8Array[];
  pages?: number;
  /** 調べた型（PDF のルール） */
  checked?: CheckedType[];
};

/** 名前（ファイル名・保存の名前）にかけた検査の件数 */
export function nameHits(name: string, rules: TextRules = DEFAULT_RULES): number {
  return checkText(name, rules).hits.length;
}

export function outputName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)}_整え済み${name.slice(dot)}` : `${name}_整え済み`;
}

/** 整える型が読み直しの結果に 1 つでも無ければ、「0 件」とは言わない（数え方の食い違いを安全側に倒す） */
export function judgeOk(removeTypes: Set<string>, counts: TypeCount[]): boolean {
  return [...removeTypes].every((id) => counts.some((c) => c.typeId === id && !c.kept && c.after === 0))
    && counts.every((c) => c.action !== "remove" || c.kept || c.after === 0);
}

/** 形式の処理が返す字（メタデータ・本文）に、共通の検査（C1・C2）をかける。どれも確認だけ（設計 §5.10） */
async function textFindings(h: FormatHandler, bytes: Uint8Array, format: Format, rules: TextRules): Promise<{ findings: Finding[]; notChecked: NotChecked[] }> {
  return textHits(await h.texts!(bytes), format, rules);
}

function textHits(r: TextsResult, format: Format, rules: TextRules): { findings: Finding[]; notChecked: NotChecked[] } {
  const findings: Finding[] = [];
  const notChecked: NotChecked[] = [...(r.notChecked ?? [])];
  let truncated = false;
  for (const item of r.items) {
    const c = checkText(item.text, rules, { pii: r.pii });
    truncated ||= c.truncated;
    for (const hit of c.hits) findings.push({ format, typeId: hit.kind, severity: "check", action: "review", where: item.where, preview: hit.preview });
  }
  if (truncated) for (const [typeId, label] of [["C1", "個人情報らしい字"], ["C2", "禁止語・庁内パスの形"]] as const) notChecked.push({ typeId, label, reason: "字が多すぎる所があり、そこは調べていません。" });
  return { findings, notChecked };
}

/** ファイル名の検査（F1。確認だけ。設計 §5.9） */
function nameFindings(name: string, format: Format, rules: TextRules): Finding[] {
  return checkText(name, rules).hits.map((h) => ({ format, typeId: "F1", severity: "check", action: "review", where: "ファイル名", preview: h.preview }));
}

export async function inspectBytes(name: string, bytes: Uint8Array, handlers: FormatHandler[], rules: TextRules): Promise<InspectedBytes> {
  const state: InspectedBytes = { findings: [], notChecked: [], removeTypes: new Set(), keepableTypes: new Set() };
  // 2 つ以上の形式に当てはまるファイル（JPEG の中に %PDF- がある など）は、片方の形式としてだけ調べると
  // もう片方の形式で開いたときの中身を見落とすので、調べずに断る
  const matched = handlers.filter((x) => x.accepts(name, bytes.subarray(0, 2048)));
  if (matched.length > 1) return { ...state, error: "ambiguous" };
  const h = matched[0];
  if (!h) return { ...state, error: "unsupported" };
  state.format = h.format;
  try {
    const r = await h.inspect(bytes, { rules });
    state.findings = r.findings;
    state.notChecked = r.notChecked;
    if (r.thumbnails?.length) state.thumbnails = r.thumbnails;
    if (r.pages !== undefined) state.pages = r.pages;
    if (r.checked) state.checked = r.checked;
    state.findings.push(...nameFindings(name, h.format, rules));
    if (h.texts) {
      const t = await textFindings(h, bytes, h.format, rules);
      state.findings.push(...t.findings);
      state.notChecked.push(...t.notChecked);
    }
  } catch (e) {
    if (e instanceof HandlerError) return { ...state, error: e.code, errorMessage: e.userMessage || undefined };
    throw e;
  }
  return withRemoveTypes(state, h);
}

/** 外せる型は、その型の remove の項目がすべて外せるもののとき（1 つでも外せない項目があれば、型ごと必ず整える） */
function withRemoveTypes(state: InspectedBytes, h: FormatHandler): InspectedBytes {
  const removeItems = state.findings.filter((f) => f.action === "remove");
  for (const f of removeItems) state.removeTypes.add(f.typeId);
  for (const id of state.removeTypes) if (removeItems.filter((f) => f.typeId === id).every((f) => h.keepable(f))) state.keepableTypes.add(id);
  return state;
}

/** 大きなファイルの入口で調べる（全体を読まない）。h は呼ぶ側が頭で選んだもの */
export async function inspectBig(name: string, blob: Blob, h: FormatHandler, rules: TextRules): Promise<InspectedBytes> {
  const state: InspectedBytes = { format: h.format, findings: [], notChecked: [], removeTypes: new Set(), keepableTypes: new Set() };
  try {
    const r = await h.big!.inspect(blob, { rules });
    state.findings = r.findings;
    state.notChecked = r.notChecked;
    state.findings.push(...nameFindings(name, h.format, rules));
    if (h.big!.texts) {
      const t = textHits(await h.big!.texts(blob), h.format, rules);
      state.findings.push(...t.findings);
      state.notChecked.push(...t.notChecked);
    }
  } catch (e) {
    if (e instanceof HandlerError) return { ...state, error: e.code, errorMessage: e.userMessage || undefined };
    throw e;
  }
  return withRemoveTypes(state, h);
}

export type TidyInput = { name: string; saveName?: string; format: Format; bytes: Uint8Array; findings: Finding[]; removeTypes: Set<string>; keepableTypes: Set<string>; rules: TextRules };
export type TidyBigInput = Omit<TidyInput, "bytes"> & { blob: Blob };

/** 整える型を決める：外せない型と、JPEG の同じ所に入っていて別々には外せない型（group が同じ）を足す */
function finalRemoveTypes(s: Omit<TidyInput, "bytes">): Set<string> {
  const removeTypes = new Set(s.removeTypes);
  for (const f of s.findings) if (f.action === "remove" && !s.keepableTypes.has(f.typeId)) removeTypes.add(f.typeId);
  for (const id of [...removeTypes]) {
    const g = s.findings.find((f) => f.typeId === id)?.group;
    if (s.format !== "jpeg" || !g) continue;
    for (const f of s.findings) if (f.group === g && f.action === "remove") removeTypes.add(f.typeId);
  }
  return removeTypes;
}

/** ファイル名（F1）と中身の字（C1・C2）の後の数を足す。字は整えたファイルをもう一度調べる */
async function addNameAndTextCounts(s: Omit<TidyInput, "bytes">, t: { counts: TypeCount[]; notChecked: NotChecked[] }, textsAfter?: () => Promise<TextsResult>) {
  const f1 = s.findings.filter((f) => f.typeId === "F1").length;
  if (f1 > 0) t.counts.push({ typeId: "F1", before: f1, after: nameHits(s.saveName ?? outputName(s.name), s.rules), action: "review", kept: false });
  const before = (id: string) => s.findings.filter((f) => f.typeId === id).length;
  if (textsAfter && (before("C1") > 0 || before("C2") > 0)) {
    const a = textHits(await textsAfter(), s.format, s.rules);
    for (const id of ["C1", "C2"]) {
      if (before(id) > 0) t.counts.push({ typeId: id, before: before(id), after: a.findings.filter((f) => f.typeId === id).length, action: "review", kept: false });
    }
    t.notChecked.push(...a.notChecked);
  }
}

/** 整えて読み直す。整えられないときは HandlerError を投げる */
export async function tidyBytes(s: TidyInput, keepOrientation: boolean, handlers: FormatHandler[]): Promise<Tidied & { removeTypes: Set<string> }> {
  const h = handlers.find((x) => x.format === s.format);
  if (!h) throw new HandlerError("unreadable");
  const removeTypes = finalRemoveTypes(s);
  const t = await h.tidy(s.bytes, removeTypes, { keepOrientation, rules: s.rules });
  await addNameAndTextCounts(s, t, h.texts ? () => h.texts!(t.bytes) : undefined);
  return { ...t, removeTypes };
}

/** 大きなファイルの入口で整えて読み直す */
export async function tidyBig(s: TidyBigInput, keepOrientation: boolean, handlers: FormatHandler[]): Promise<TidiedBlob & { removeTypes: Set<string> }> {
  const h = handlers.find((x) => x.format === s.format);
  if (!h?.big) throw new HandlerError("unreadable");
  const removeTypes = finalRemoveTypes(s);
  const t = await h.big.tidy(s.blob, removeTypes, { keepOrientation, rules: s.rules });
  await addNameAndTextCounts(s, t, h.big.texts ? () => h.big!.texts!(t.blob) : undefined);
  return { ...t, removeTypes };
}
