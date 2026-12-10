// SPDX-License-Identifier: AGPL-3.0-only
// Office（.docx・.xlsx・.pptx）の共通の型 O1〜O7 を見つけ、整え、読み直す（設計 §5.2・docs/types-office.md）。
//   O1 文書のプロパティ（整える）  O2 コメントと書き手（整える。インクは確認）  O3 埋め込み（確認）
//   O4 画像の撮影情報（整える）  O5 保存先のパス（テンプレートは整える。リンクは確認）  O6 カスタム XML（整える）  O7 マクロ（警告）
// 部品は、確かめられなかった Content type に頼らず、部品の名前の形・根の要素の名前・関係の種類の末尾で見分ける。
import { shown } from "../../common/shown.ts";
import type { Finding, NotChecked, Severity, TypeCount } from "../../common/types.ts";
import { detectJpeg } from "../jpeg/detect.ts";
import { sanitizeJpeg } from "../jpeg/sanitize.ts";
import { verifyJpeg } from "../jpeg/scan.ts";
import { detectPng } from "../png/detect.ts";
import { sanitizePng } from "../png/sanitize.ts";
import { verifyPng } from "../png/scan.ts";
import type { TextItem } from "../meta-text.ts";
import { checkIntegrity, loadPackage, readRels, relsPathOf, removePart, removeRels, savePackage, type Pkg } from "./package.ts";
import { attr, childEls, elements, escapeXml, local, parsePart, removeWhere, root, serializeXml, textOf, writePart, type XDoc, type XElem, type XNode } from "./xml.ts";
import { OfficeError, readZip, writeZip } from "./zip.ts";

export type OfficeKind = "docx" | "xlsx" | "pptx";
export type Opened = { pkg: Pkg; kind: OfficeKind; main: string };

/** 頭が ZIP（PK\3\4）か。空の ZIP（PK\5\6）は Office ではないので見ない */
export const isZip = (h: Uint8Array) => h.length >= 4 && h[0] === 0x50 && h[1] === 0x4b && h[2] === 3 && h[3] === 4;
/** 頭が OLE の複合ファイル（D0 CF 11 E0 A1 B1 1A E1）か。パスワード付きの Office と古い形式（.doc など）がこの形 */
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
export const isOle = (h: Uint8Array) => h.length >= 8 && OLE.every((x, i) => h[i] === x);

const STRICT = "purl.oclc.org/ooxml/";
const MAIN_ROOT: Record<string, OfficeKind> = { document: "docx", workbook: "xlsx", presentation: "pptx" };
const relEnds = (type: string, tail: string) => type.toLowerCase().endsWith(tail.toLowerCase());
export const base = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/** ZIP を開き、主な部品の根で Word・Excel・PowerPoint を見分ける。want と違えば OfficeError("mismatch") */
export function openOffice(bytes: Uint8Array, want: OfficeKind): Opened {
  if (isOle(bytes)) throw new OfficeError("encrypted");
  const pkg = loadPackage(readZip(bytes));
  const rels = readRels(pkg, "");
  if (rels.some((r) => r.type.includes(STRICT))) throw new OfficeError("strict");
  const main = rels.find((r) => !r.external && relEnds(r.type, "/officeDocument"))?.path;
  const mainBytes = main ? pkg.parts.get(main) : undefined;
  if (!main || !mainBytes) throw new OfficeError("unreadable");
  const r = root(parsePart(mainBytes));
  if (r.attrs.some((a) => a.name.startsWith("xmlns") && a.raw.includes(STRICT))) throw new OfficeError("strict");
  const kind = MAIN_ROOT[local(r.name)];
  if (!kind) throw new OfficeError("unreadable");
  if (kind !== want) throw new OfficeError("mismatch");
  return { pkg, kind, main };
}

const isXmlName = (name: string) => /\.(xml|rels|vml)$/i.test(name);

/** 部品の根の要素の名前（頭の 4KB だけを読む。大きなシートを読み切らないため） */
function rootLocalOf(b: Uint8Array): string | null {
  const s = new TextDecoder("utf-8").decode(b.subarray(0, 4096));
  const m = /<(?![?!])([^\s/>]+)/.exec(s);
  return m ? local(m[1]!) : null;
}

/** コメントの部品の根。本体（コメントの字）と、書き手や追加の情報の部品 */
const COMMENT_BODY = new Set(["comments", "ThreadedComments", "cmLst"]);
const COMMENT_AUX = new Set(["commentsEx", "commentsIds", "commentsExtensible", "people", "personList", "cmAuthorLst", "authorLst"]);
const COMMENT_ITEM = new Set(["comment", "threadedComment", "cm"]);
/** 書き手の名前・連絡先が入る属性（残り探しに使う） */
export const AUTHOR_ATTRS = new Set(["author", "initials", "displayName", "userId", "name", "providerId"]);
/** Word の本文の、コメントの印 */
const COMMENT_MARKS = new Set(["commentRangeStart", "commentRangeEnd", "commentReference"]);

const CORE_REL = "/metadata/core-properties";
const APP_REL = "/extended-properties";
const CUSTOM_REL = "/custom-properties";
const APP_KEYS = ["Company", "Manager", "Template", "TotalTime", "HyperlinkBase"];
const HIGH_CORE = new Set(["creator", "lastModifiedBy"]);
/** 庁内のパス（file:・UNC・X:\・X:/） */
const LOCAL_PATH = /^(file:|\\\\|\/\/|[A-Za-z]:[\\/])/i;

/** 見つけた字（伏せずに出す。src/common/shown.ts） */
export const head = (s: string) => shown(s);

type Parts = {
  core?: string;
  app?: string;
  custom?: string;
  comments: Array<{ name: string; body: boolean }>;
  ink: string[];
  embeddings: string[];
  media: string[];
  customXml: string[];
  vba: string[];
};

function packageRel(pkg: Pkg, tail: string): string | undefined {
  const r = readRels(pkg, "").find((x) => !x.external && relEnds(x.type, tail));
  return r && pkg.parts.has(r.path) ? r.path : undefined;
}

function classify(o: Opened): Parts {
  const p: Parts = { comments: [], ink: [], embeddings: [], media: [], customXml: [], vba: [] };
  p.core = packageRel(o.pkg, CORE_REL);
  p.app = packageRel(o.pkg, APP_REL);
  p.custom = packageRel(o.pkg, CUSTOM_REL);
  for (const [name, b] of o.pkg.parts) {
    const lower = name.toLowerCase();
    if (lower.startsWith("customxml/")) { p.customXml.push(name); continue; }
    if (base(lower) === "vbaproject.bin") p.vba.push(name);
    if (lower.includes("/embeddings/")) p.embeddings.push(name);
    if (/(^|\/)ink\/[^/]+$/.test(lower)) p.ink.push(name);
    if (lower.includes("/media/") && (isJpeg(b) || isPng(b))) p.media.push(name);
    if (/\.xml$/i.test(name) && !lower.includes("/_rels/")) {
      const r = rootLocalOf(b);
      if (r && COMMENT_BODY.has(r)) p.comments.push({ name, body: true });
      else if (r && COMMENT_AUX.has(r)) p.comments.push({ name, body: false });
    }
  }
  return p;
}

const isJpeg = (b: Uint8Array) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPng = (b: Uint8Array) => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;

/** 画像の中の、整える項目（JPEG・PNG の型）。読めなければ null */
function imageFindings(b: Uint8Array): Finding[] | null {
  try {
    return (isJpeg(b) ? detectJpeg(b) : detectPng(b)).filter((f) => f.action === "remove");
  } catch {
    return null;
  }
}

type Cache = Map<string, XDoc>;
function doc(o: Opened, cache: Cache, name: string): XDoc | null {
  const hit = cache.get(name);
  if (hit) return hit;
  const b = o.pkg.parts.get(name);
  if (!b) return null;
  const d = parsePart(b);
  cache.set(name, d);
  return d;
}

/** テンプレートの場所（Word の settings の w:attachedTemplate と、それが指す外の関係） */
function attachedTemplate(o: Opened, cache: Cache): { settings: string; el: XElem; relId: string; target: string } | null {
  if (o.kind !== "docx") return null;
  const settings = readRels(o.pkg, o.main).find((r) => !r.external && relEnds(r.type, "/settings"))?.path;
  if (!settings) return null;
  const d = doc(o, cache, settings);
  if (!d) return null;
  const el = [...elements(d, (e) => local(e.name) === "attachedTemplate")][0];
  if (!el) return null;
  const relId = el.attrs.find((a) => local(a.name) === "id")?.raw.slice(1, -1) ?? "";
  const target = readRels(o.pkg, settings).find((r) => r.id === relId)?.target ?? "";
  return { settings, el, relId, target };
}

/** 外を指す関係のうち、庁内のパスの形のもの（テンプレートと、X3 の外部参照は除く） */
function localLinks(o: Opened): Array<{ part: string; target: string }> {
  const out: Array<{ part: string; target: string }> = [];
  for (const rp of o.pkg.parts.keys()) {
    if (!rp.toLowerCase().endsWith(".rels")) continue;
    const m = /^(.*?)_rels\/([^/]+)\.rels$/.exec(rp);
    if (!m) continue;
    const src = m[2] === "" ? m[1]! : `${m[1]}${m[2]}`;
    for (const r of readRels(o.pkg, src)) {
      if (!r.external || relEnds(r.type, "/attachedTemplate") || relEnds(r.type, "/externalLinkPath")) continue;
      if (LOCAL_PATH.test(r.target.trim())) out.push({ part: src, target: r.target });
    }
  }
  return out;
}

/** O1〜O7 を見つける */
export function detectCommon(o: Opened): { findings: Finding[]; notChecked: NotChecked[] } {
  const findings: Finding[] = [];
  const notChecked: NotChecked[] = [];
  const cache: Cache = new Map();
  const p = classify(o);
  const add = (typeId: string, severity: Severity, action: Finding["action"], where: string, preview?: string) =>
    findings.push({ format: o.kind, typeId, severity, action, where, ...(preview ? { preview } : {}) });

  // O1
  if (p.core) {
    for (const el of childEls(root(doc(o, cache, p.core)!))) {
      const t = textOf(el).trim();
      if (t) add("O1", HIGH_CORE.has(local(el.name)) ? "high" : "check", "remove", `文書のプロパティ（${local(el.name)}）`, head(t));
    }
  }
  if (p.app) {
    for (const el of childEls(root(doc(o, cache, p.app)!))) {
      const k = local(el.name);
      const t = textOf(el).trim();
      if (APP_KEYS.includes(k) && t && !(k === "TotalTime" && t === "0")) add("O1", k === "Company" || k === "Manager" ? "high" : "check", "remove", `文書のプロパティ（${k}）`, head(t));
    }
  }
  if (p.custom) {
    const props = [...elements(doc(o, cache, p.custom)!, (e) => local(e.name) === "property")];
    if (props.length === 0) add("O1", "check", "remove", "ユーザー設定のプロパティ（空）");
    props.forEach((_, i) => add("O1", "check", "remove", `ユーザー設定のプロパティ（${i + 1} 個目）`));
  }

  // O2
  for (const c of p.comments) {
    if (!c.body) { add("O2", "high", "remove", `コメントの書き手などの情報（${base(c.name)}）`); continue; }
    const items = [...elements(doc(o, cache, c.name)!, (e) => COMMENT_ITEM.has(local(e.name)))];
    if (items.length === 0) add("O2", "check", "remove", `コメント（${base(c.name)}・空）`);
    for (const it of items) add("O2", "high", "remove", `コメント（${base(c.name)}）`, head(textOf(it)));
  }
  for (const n of p.ink) add("O2", "check", "review", `インクの注釈（${base(n)}）`);

  // O3
  for (const n of p.embeddings) add("O3", "check", "review", `埋め込まれたファイル（${base(n)}）`);

  // O4
  for (const n of p.media) {
    const f = imageFindings(o.pkg.parts.get(n)!);
    if (f === null) notChecked.push({ typeId: "O4", label: "画像の撮影情報", reason: "読めない画像があり、その画像は調べていません。" });
    else if (f.length > 0) add("O4", f.some((x) => x.severity === "high") ? "high" : "check", "remove", `画像（${base(n)}）`);
  }

  // O5
  const t = attachedTemplate(o, cache);
  if (t) add("O5", "check", "remove", "テンプレートの場所（settings.xml）", t.target ? head(t.target) : undefined);
  for (const l of localLinks(o)) add("O5", "check", "review", `リンク先のパス（${base(l.part)}）`, head(l.target));

  // O6
  for (const n of p.customXml) if (/^customxml\/item\d*\.xml$/i.test(n)) add("O6", "check", "remove", `カスタム XML（${base(n)}）`);

  // O7
  for (const n of p.vba) add("O7", "high", "warn", `マクロ（${n}）`);

  return { findings, notChecked };
}

/** 書き戻す XML の部品 */
function flush(o: Opened, cache: Cache, dirty: Set<string>) {
  for (const n of dirty) {
    const d = cache.get(n);
    if (d && o.pkg.parts.has(n)) o.pkg.parts.set(n, writePart(d));
  }
}

/** 残り探しのための記録。values：外した値。regions：外した所の書かれたままの字（その中の出現は「外したもの」として数える） */
export type Removed = { values: Set<string>; regions: string[] };

const dec = new TextDecoder("utf-8");
export function addValue(r: Removed, v: string | undefined) {
  const t = (v ?? "").trim();
  if ([...t].length >= 2) r.values.add(t);
}
function removePartRecorded(o: Opened, r: Removed, name: string) {
  const b = o.pkg.parts.get(name);
  if (b) r.regions.push(dec.decode(b));
  const rels = o.pkg.parts.get(relsPathOf(name));
  if (rels) r.regions.push(dec.decode(rels));
  removePart(o.pkg, name);
}
/** 子孫の要素の字と、書き手の属性を値として記録する */
export function recordValues(r: Removed, n: XElem | XDoc, withText = true) {
  for (const el of elements(n)) {
    for (const a of el.attrs) if (AUTHOR_ATTRS.has(local(a.name))) addValue(r, attr(el, a.name));
    if (withText && !el.children.some((c) => c.type === "el")) addValue(r, textOf(el));
  }
}

/** 空になった Word の run（w:rPr だけ）を外す */
export function dropEmptyRuns(n: XElem | XDoc): number {
  return removeWhere(n, (e) => local(e.name) === "r" && e.name.startsWith("w:") && !e.selfClose && e.children.every((c) => c.type === "text" ? !c.raw.trim() : c.type === "el" && local(c.name) === "rPr"));
}

export type CommonTidy = { removed: Removed; notDone: string[] };

/** 整える（o.pkg を書き換える）。画像の画素が変わったら OfficeError("imageChanged") */
export function tidyCommon(o: Opened, removeTypes: Set<string>, opts: { keepOrientation: boolean }, removed: Removed = { values: new Set(), regions: [] }): CommonTidy {
  const cache: Cache = new Map();
  const dirty = new Set<string>();
  const notDone: string[] = [];
  const p = classify(o);

  if (removeTypes.has("O1")) {
    if (p.core) {
      const d = doc(o, cache, p.core)!;
      const r = root(d);
      for (const el of childEls(r)) {
        if (!textOf(el).trim()) continue;
        addValue(removed, textOf(el));
        removed.regions.push(serializeXml(el));
      }
      r.children = r.children.filter((c) => c.type !== "el" || !textOf(c).trim());
      dirty.add(p.core);
    }
    if (p.app) {
      const d = doc(o, cache, p.app)!;
      const r = root(d);
      r.children = r.children.filter((c: XNode) => {
        if (c.type !== "el" || !APP_KEYS.includes(local(c.name))) return true;
        addValue(removed, textOf(c));
        removed.regions.push(serializeXml(c));
        return false;
      });
      dirty.add(p.app);
    }
    if (p.custom) {
      const d = doc(o, cache, p.custom)!;
      recordValues(removed, d);
      cache.delete(p.custom);
      removePartRecorded(o, removed, p.custom);
    }
  }

  if (removeTypes.has("O2")) {
    for (const c of p.comments) {
      const d = doc(o, cache, c.name);
      if (d) recordValues(removed, d);
      cache.delete(c.name);
      removePartRecorded(o, removed, c.name);
    }
    if (o.kind === "docx") {
      // 本文・ヘッダー・フッター・脚注の、コメントの印（字は入っていない）
      for (const [name, b] of o.pkg.parts) {
        if (!/^word\/[^/]+\.xml$/i.test(name) || !dec.decode(b).includes("comment")) continue;
        const d = doc(o, cache, name)!;
        if (removeWhere(d, (e) => e.name.startsWith("w:") && COMMENT_MARKS.has(local(e.name))) > 0) {
          dropEmptyRuns(d);
          dirty.add(name);
        }
      }
    }
    // Excel のメモの図（VML）は excel.ts の tidyNoteDrawings が外す（コメントの部品を外す前に呼ぶ）
  }

  if (removeTypes.has("O4")) {
    for (const n of p.media) {
      const b = o.pkg.parts.get(n)!;
      const f = imageFindings(b);
      if (!f || f.length === 0) continue;
      const types = new Set(f.map((x) => x.typeId));
      const out = isJpeg(b) ? sanitizeJpeg(b, { remove: types, keepOrientation: opts.keepOrientation }) : sanitizePng(b, { remove: types, keepOrientation: opts.keepOrientation });
      const v = isJpeg(b) ? verifyJpeg(b, out, types) : verifyPng(b, out, types);
      if (!v.imageSame) throw new OfficeError("imageChanged");
      o.pkg.parts.set(n, out);
    }
  }

  if (removeTypes.has("O5")) {
    const t = attachedTemplate(o, cache);
    if (t) {
      removeWhere(doc(o, cache, t.settings)!, (e) => e === t.el);
      dirty.add(t.settings);
      addValue(removed, t.target);
      const relsBytes = o.pkg.parts.get(relsPathOf(t.settings));
      if (relsBytes) {
        const relEl = [...elements(parsePart(relsBytes), (e) => e.name === "Relationship" && attr(e, "Id") === t.relId)][0];
        if (relEl) removed.regions.push(serializeXml(relEl));
      }
      flush(o, cache, dirty);
      removeRels(o.pkg, t.settings, (r) => r.id === t.relId);
    }
  }

  if (removeTypes.has("O6")) {
    for (const n of p.customXml) {
      if (!o.pkg.parts.has(n)) continue;
      if (/\.xml$/i.test(n) && !n.toLowerCase().includes("/_rels/")) {
        try { recordValues(removed, parsePart(o.pkg.parts.get(n)!)); } catch { /* 読めない部品も外す */ }
      }
      removePartRecorded(o, removed, n);
    }
  }

  flush(o, cache, dirty);
  savePackage(o.pkg);
  return { removed, notDone };
}

/** 字の並びの数（そのままと、XML の言い換えの形） */
function occurrences(text: string, v: string): number {
  let n = 0;
  for (const form of new Set([v, escapeXml(v), escapeXml(v).replace(/'/g, "&apos;")])) {
    for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + form.length)) n++;
  }
  return n;
}

/** 残り探しにかける値の数の上限（自分で決めた値。多すぎるときは「確かめきれない」とする） */
export const MAX_VALUES = 2000;

/** XML の部品だけを字として読み、値ごとの出現の数を数える */
function countValues(parts: Map<string, Uint8Array>, values: string[]): number[] {
  const out = values.map(() => 0);
  for (const [name, b] of parts) {
    if (!isXmlName(name)) continue;
    const s = dec.decode(b);
    values.forEach((v, i) => { out[i]! += occurrences(s, v); });
  }
  return out;
}

export type VerifyResult = { counts: TypeCount[]; leftValues: number; unverified: boolean; broken: string[] };

/**
 * 読み直す：整えた ZIP を最初から開いて数え直し、外した値が残っていないかを数で照らし、関係の食い違いを探す。
 * 値は「整える前の全部の出現 − 外した所の中の出現」より多く残っていれば残りとする（本文など、外さない所にもともとある分は数えない）
 */
export function verifyCommon(before: { parts: Map<string, Uint8Array>; findings: Finding[]; integrity: string[] }, after: Opened, removeTypes: Set<string>, removed: Removed, detect: (o: Opened) => Finding[] = (o) => detectCommon(o).findings): VerifyResult {
  const a = detect(after);
  const counts = countTypes(before.findings, a, removeTypes, /^[OWXP]\d$/);
  const values = [...removed.values];
  const unverified = values.length > MAX_VALUES;
  let leftValues = 0;
  if (!unverified && values.length > 0) {
    const b = countValues(before.parts, values);
    const x = countValues(after.pkg.parts, values);
    values.forEach((v, i) => {
      const inRegions = removed.regions.reduce((n, r) => n + occurrences(r, v), 0);
      if (x[i]! > b[i]! - inRegions) leftValues++;
    });
  }
  const was = new Set(before.integrity);
  const broken = checkIntegrity(after.pkg).filter((s) => !was.has(s));
  return { counts, leftValues, unverified, broken };
}

/** 型ごとの前→後。remove の型は remove の項目だけを数え、混ざった確認の項目は reviewAfter にする */
export function countTypes(before: Finding[], after: Finding[], removeTypes: Set<string>, only: RegExp): TypeCount[] {
  const ids = [...new Set([...before, ...after].map((f) => f.typeId))].filter((id) => only.test(id));
  return ids.map((typeId) => {
    const n = (list: Finding[], act?: Finding["action"]) => list.filter((f) => f.typeId === typeId && (act === undefined || f.action === act)).length;
    const br = n(before, "remove"), ar = n(after, "remove");
    if (br > 0 || ar > 0) {
      const rv = after.filter((f) => f.typeId === typeId && f.action !== "remove").length;
      return { typeId, before: br, after: ar, action: "remove" as const, kept: br > 0 && !removeTypes.has(typeId), ...(rv > 0 ? { reviewAfter: rv } : {}) };
    }
    const action = [...before, ...after].find((f) => f.typeId === typeId)!.action;
    return { typeId, before: n(before), after: n(after), action, kept: false };
  });
}

// ---- 共通の検査（C1・C2）にかける字 ----

/** 字を集める部品の根 */
const TEXT_ROOTS = new Set(["document", "hdr", "ftr", "footnotes", "endnotes", "comments", "sst", "worksheet", "sld", "notes", "cmLst", "ThreadedComments", "people", "personList", "cmAuthorLst", "authorLst"]);
/** 字の要素（w:t・a:t・t・削除された字・フィールドの式・PowerPoint のコメントの字） */
const TEXT_ELS = new Set(["t", "delText", "instrText", "delInstrText", "text"]);
/** ここで行を分ける */
const LINE_ELS = new Set(["p", "si", "c", "comment", "threadedComment", "cm", "is", "tc"]);

function linesOf(n: XElem | XDoc): string {
  const lines: string[] = [""];
  const walk = (x: XElem | XDoc) => {
    for (const c of x.children) {
      if (c.type !== "el") continue;
      const l = local(c.name);
      if (LINE_ELS.has(l)) lines.push("");
      // 書き手の名前・連絡先（コメント・変更履歴の w:author など）。name は図形の名前などが多いので見ない
      for (const a of c.attrs) {
        const k = local(a.name);
        if (k === "name" || !AUTHOR_ATTRS.has(k)) continue;
        const v = attr(c, a.name)?.trim();
        if (v) lines.push(v, "");
      }
      if (TEXT_ELS.has(l)) lines[lines.length - 1] += textOf(c);
      else walk(c);
      if (LINE_ELS.has(l)) lines.push("");
    }
  };
  walk(n);
  return lines.map((s) => s.trim()).filter(Boolean).join("\n");
}

function partLabel(name: string): string {
  const b = base(name);
  const l = name.toLowerCase();
  if (/document\d*\.xml$/.test(b)) return `本文（${b}）`;
  if (l.includes("header")) return `ヘッダー（${b}）`;
  if (l.includes("footer")) return `フッター（${b}）`;
  if (b === "footnotes.xml") return "脚注";
  if (b === "endnotes.xml") return "文末脚注";
  if (l.includes("comment") || l.includes("people") || l.includes("person") || l.includes("author")) return `コメント（${b}）`;
  if (b === "sharedStrings.xml") return "セルの字";
  if (l.includes("/worksheets/")) return `シート（${b}）`;
  if (l.includes("/notesslides/")) return `ノート（${b}）`;
  if (l.includes("/slides/")) return `スライド（${b}）`;
  return `部品（${b}）`;
}

/** 本文・セル・スライド・ノート・コメント・プロパティ・ヘッダー・フッターの字 */
export function officeTexts(o: Opened): TextItem[] {
  const items: TextItem[] = [];
  const p = classify(o);
  for (const [n, where] of [[p.core, "文書のプロパティ"], [p.app, "文書のプロパティ"], [p.custom, "ユーザー設定のプロパティ"]] as const) {
    if (!n) continue;
    const d = parsePart(o.pkg.parts.get(n)!);
    const text = [...elements(d, (e) => !e.children.some((c) => c.type === "el"))].map((e) => textOf(e).trim()).filter(Boolean).join("\n");
    if (text) items.push({ where: where, text });
  }
  for (const [name, b] of o.pkg.parts) {
    if (!/\.xml$/i.test(name) || name.toLowerCase().includes("/_rels/")) continue;
    const r = rootLocalOf(b);
    if (!r || !TEXT_ROOTS.has(r)) continue;
    const text = linesOf(parsePart(b));
    if (text) items.push({ where: partLabel(name), text });
  }
  return items;
}
