// SPDX-License-Identifier: AGPL-3.0-only
// Excel の型 X1〜X6 を見つけ、X4 を整える（設計 §5.2・docs/types-office.md）。
//   X1 非表示のシート  X2 非表示の行・列  X3 外部参照  X5 名前の定義・データ接続  X6 見えない書式（どれも確認）
//   X4 ピボットの記録（整える：部品を外し、定義に refreshOnLoad="1"・saveData="0"。定義の sharedItems に残る値は確認）
// あわせて、コメント（O2）を外すときのメモの図（VML）と、シートの legacyDrawing を外す。
// SpreadsheetML は頭を付けずに書くことが多いが、x: などの頭でも読めるよう、要素は名前の末尾（local）で見る。
import type { Finding, Severity } from "../../common/types.ts";
import { addValue, base, head, type Opened, type Removed } from "./common.ts";
import { readRels, relsPathOf, removePart, removeRels, savePackage } from "./package.ts";
import { attr, childEls, elements, local, parsePart, removeAttrs, removeWhere, root, setAttr, textOf, writePart, type XDoc, type XElem } from "./xml.ts";

const dec = new TextDecoder("utf-8");
const ends = (type: string, tail: string) => type.toLowerCase().endsWith(tail.toLowerCase());
const isTrue = (v: string | undefined) => v === "1" || v === "true";
const kids = (el: XElem, name: string) => childEls(el).filter((c) => local(c.name) === name);
const kid = (el: XElem | undefined, name: string) => (el ? kids(el, name)[0] : undefined);

/** 根の要素の名前（local）で部品を集める */
function partsByRoot(o: Opened, names: Set<string>): Array<{ name: string; doc: XDoc }> {
  const out: Array<{ name: string; doc: XDoc }> = [];
  for (const [name, b] of o.pkg.parts) {
    if (!/^xl\/.+\.xml$/i.test(name) || name.toLowerCase().includes("/_rels/")) continue;
    const s = dec.decode(b.subarray(0, 4096));
    const m = /<(?![?!])([^\s/>]+)/.exec(s);
    if (!m || !names.has(local(m[1]!))) continue;
    out.push({ name, doc: parsePart(b) });
  }
  return out;
}

// ---- X6：見えない書式 ----

/** 色を比べるための鍵（rgb は末尾 6 桁。テーマの 0 は背景の白、1 は字の黒とみなす） */
function colorKey(el: XElem | undefined): string | undefined {
  if (!el) return undefined;
  const rgb = attr(el, "rgb");
  if (rgb) return rgb.slice(-6).toUpperCase();
  const tint = attr(el, "tint");
  const theme = attr(el, "theme");
  if (theme !== undefined) return !tint || Number(tint) === 0 ? (theme === "0" ? "FFFFFF" : theme === "1" ? "000000" : `t${theme}`) : `t${theme}/${tint}`;
  const idx = attr(el, "indexed");
  if (idx !== undefined) return idx === "8" ? "000000" : idx === "9" ? "FFFFFF" : `i${idx}`;
  return undefined;
}

/** 見えない書式の cellXfs の番号（表示形式が ;;; か、字の色と塗りの色が同じ） */
function hiddenXfs(o: Opened): Set<number> {
  const out = new Set<number>();
  const st = partsByRoot(o, new Set(["styleSheet"]))[0];
  if (!st) return out;
  const r = root(st.doc);
  const hiddenFmt = new Set<string>();
  for (const f of elements(r, (e) => local(e.name) === "numFmt")) {
    if ((attr(f, "formatCode") ?? "").replace(/"[^"]*"/g, "").trim() === ";;;") hiddenFmt.add(attr(f, "numFmtId") ?? "");
  }
  const fonts = kids(kid(r, "fonts") ?? r, "font");
  const fills = kids(kid(r, "fills") ?? r, "fill");
  const xfs = kid(r, "cellXfs");
  if (!xfs) return out;
  kids(xfs, "xf").forEach((xf, i) => {
    if (hiddenFmt.has(attr(xf, "numFmtId") ?? "0")) { out.add(i); return; }
    const font = colorKey(kid(fonts[Number(attr(xf, "fontId") ?? "0")], "color"));
    if (!font) return;
    const pf = kid(fills[Number(attr(xf, "fillId") ?? "0")], "patternFill");
    const type = pf ? attr(pf, "patternType") ?? "none" : "none";
    const fill = type === "none" ? "FFFFFF" : type === "solid" ? colorKey(kid(pf, "fgColor")) : undefined;
    if (fill && fill === font) out.add(i);
  });
  return out;
}

/** 共有の字の表（sst の si ごとの字） */
function sharedStrings(o: Opened): string[] {
  const sst = partsByRoot(o, new Set(["sst"]))[0];
  return sst ? kids(root(sst.doc), "si").map((si) => textOf(si)) : [];
}

/** セルに出る値（共有の字・その場の字・数や式の値） */
function cellValue(c: XElem, sst: string[]): string {
  const t = attr(c, "t");
  if (t === "inlineStr") return textOf(kid(c, "is") ?? c);
  const v = textOf(kid(c, "v") ?? c).trim();
  return t === "s" ? sst[Number(v)] ?? "" : v;
}

/** 値の入ったセル（v か is に字がある） */
const hasValue = (c: XElem) => childEls(c).some((x) => (local(x.name) === "v" || local(x.name) === "is") && textOf(x).trim() !== "");

// ---- X4：ピボットの記録 ----

/** ピボットの記録の部品と、それを指す定義 */
function pivotRecords(o: Opened, defs: Array<{ name: string; doc: XDoc }>): Array<{ records: string; def?: { name: string; doc: XDoc; relId: string } }> {
  const out: Array<{ records: string; def?: { name: string; doc: XDoc; relId: string } }> = [];
  for (const { name } of partsByRoot(o, new Set(["pivotCacheRecords"]))) {
    let def: { name: string; doc: XDoc; relId: string } | undefined;
    for (const d of defs) {
      const r = readRels(o.pkg, d.name).find((x) => !x.external && x.path.toLowerCase() === name.toLowerCase());
      if (r) def = { ...d, relId: r.id };
    }
    out.push({ records: name, ...(def ? { def } : {}) });
  }
  return out;
}

/** 定義の sharedItems に入っている値の数 */
function sharedValues(d: XDoc): number {
  let n = 0;
  for (const si of elements(d, (e) => local(e.name) === "sharedItems")) n += childEls(si).filter((c) => attr(c, "v") !== undefined).length;
  return n;
}

export function detectExcel(o: Opened): Finding[] {
  if (o.kind !== "xlsx") return [];
  const out: Finding[] = [];
  const add = (typeId: string, severity: Severity, action: Finding["action"], where: string, preview?: string) =>
    out.push({ format: "xlsx", typeId, severity, action, where, ...(preview ? { preview } : {}) });
  const wb = parsePart(o.pkg.parts.get(o.main)!);

  // X1
  [...elements(wb, (e) => local(e.name) === "sheet")].forEach((s, i) => {
    const state = attr(s, "state");
    if (state === "hidden" || state === "veryHidden") add("X1", state === "veryHidden" ? "high" : "check", "review", `非表示のシート（${i + 1} 枚目${state === "veryHidden" ? "・Excel の画面から戻せない形" : ""}）`, head(attr(s, "name") ?? ""));
  });

  // X2・X6
  const xfs = hiddenXfs(o);
  let sst: string[] | undefined;
  for (const { name, doc } of partsByRoot(o, new Set(["worksheet"]))) {
    const rows = [...elements(doc, (e) => local(e.name) === "row" && isTrue(attr(e, "hidden")))].length;
    const cols = [...elements(doc, (e) => local(e.name) === "col" && isTrue(attr(e, "hidden")))].length;
    if (rows + cols > 0) add("X2", "check", "review", `非表示の行・列（${base(name)}・行 ${rows}・列の範囲 ${cols}）`);
    if (xfs.size > 0) {
      const cells = [...elements(doc, (e) => local(e.name) === "c" && xfs.has(Number(attr(e, "s") ?? "0")) && hasValue(e))];
      sst ??= sharedStrings(o);
      const values = cells.map((c) => `${attr(c, "r") ?? ""}：${cellValue(c, sst!)}`);
      if (cells.length > 0) add("X6", "high", "review", `見えない書式のセル（${base(name)}・${cells.length} 個）`, head(values.join(" ／ ")));
    }
  }

  // X3
  for (const { name } of partsByRoot(o, new Set(["externalLink"]))) {
    const target = readRels(o.pkg, name).find((r) => r.external)?.target;
    add("X3", "check", "review", `外部参照（${base(name)}）`, target ? head(target) : undefined);
  }

  // X4
  const defs = partsByRoot(o, new Set(["pivotCacheDefinition"]));
  for (const p of pivotRecords(o, defs)) add("X4", "high", "remove", `ピボットの記録（${base(p.records)}）`);
  for (const d of defs) {
    const n = sharedValues(d.doc);
    if (n > 0) add("X4", "check", "review", `ピボットの定義に残る値（${base(d.name)}・${n} 個）`);
  }

  // X5
  for (const dn of elements(wb, (e) => local(e.name) === "definedName")) {
    const nm = attr(dn, "name") ?? "";
    if (nm.startsWith("_xlnm.")) continue; // 印刷範囲などの決まった名前
    if (isTrue(attr(dn, "hidden"))) add("X5", "check", "review", "名前の定義（非表示）", head(nm));
    else if (/\[\d+\]/.test(dn.children.map((c) => (c.type === "text" ? c.raw : "")).join(""))) add("X5", "check", "review", "名前の定義（外部を指す）", head(nm));
  }
  for (const { name, doc } of partsByRoot(o, new Set(["connections"]))) {
    const cs = [...elements(doc, (e) => local(e.name) === "connection")];
    if (cs.length === 0) add("X5", "check", "review", `データ接続（${base(name)}）`);
    for (const c of cs) add("X5", "check", "review", `データ接続（${base(name)}）`, head(attr(c, "name") ?? ""));
  }
  return out;
}

/** X4 を整える（o.pkg を書き換える） */
export function tidyExcel(o: Opened, removeTypes: Set<string>, removed: Removed): string[] {
  if (o.kind !== "xlsx" || !removeTypes.has("X4")) return [];
  const defs = partsByRoot(o, new Set(["pivotCacheDefinition"]));
  for (const p of pivotRecords(o, defs)) {
    const b = o.pkg.parts.get(p.records)!;
    for (const el of elements(parsePart(b))) addValue(removed, attr(el, "v"));
    removed.regions.push(dec.decode(b));
    const rels = o.pkg.parts.get(relsPathOf(p.records));
    if (rels) removed.regions.push(dec.decode(rels));
    if (p.def) {
      // 定義から記録への r:id を外し、開いたときに作り直させる
      const r = root(p.def.doc);
      removeAttrs(r, (n) => local(n) === "id" && n.includes(":") && attr(r, n) === p.def!.relId);
      setAttr(r, "refreshOnLoad", "1");
      // 記録を持たない形にする（saveData が 1 のまま id を外すと、Excel が修復を求める。MS-OI29500 18.10.1.67）
      setAttr(r, "saveData", "0");
      o.pkg.parts.set(p.def.name, writePart(p.def.doc));
    }
    removePart(o.pkg, p.records);
  }
  savePackage(o.pkg);
  return [];
}

/**
 * コメント（O2）を外すときに、メモの図（VML）とシートの legacyDrawing を外す。コメントの部品を外す前に呼ぶ。
 * VML にメモ（ObjectType="Note"）のほかの図形（ボタンなど）もあれば外さず、notDone に決まった文を返す
 */
export function tidyNoteDrawings(o: Opened, removeTypes: Set<string>, removed: Removed): string[] {
  if (o.kind !== "xlsx" || !removeTypes.has("O2")) return [];
  const notDone = new Set<string>();
  for (const { name, doc } of partsByRoot(o, new Set(["worksheet"]))) {
    const rels = readRels(o.pkg, name);
    if (!rels.some((r) => !r.external && ends(r.type, "/comments"))) continue;
    for (const ld of [...elements(doc, (e) => local(e.name) === "legacyDrawing")]) {
      const id = ld.attrs.find((a) => local(a.name) === "id")?.raw.slice(1, -1);
      const rel = rels.find((r) => r.id === id && !r.external && ends(r.type, "/vmlDrawing"));
      const b = rel && o.pkg.parts.get(rel.path);
      if (!rel || !b) continue;
      const vml = dec.decode(b);
      const kinds = [...vml.matchAll(/ObjectType\s*=\s*["']?(\w+)/g)].map((m) => m[1]);
      if (kinds.length === 0 || kinds.some((k) => k !== "Note")) {
        notDone.add("Excel のメモの図（VML）にほかの図形も入っているため、メモの図は外していません。");
        continue;
      }
      removed.regions.push(vml);
      removeWhere(doc, (e) => e === ld);
      o.pkg.parts.set(name, writePart(doc));
      removeRels(o.pkg, name, (r) => r.id === rel.id);
      // ほかから指されていなければ、VML の部品も外す
      const others = [...o.pkg.parts.keys()].some((rp) => rp.toLowerCase().endsWith(".rels") && dec.decode(o.pkg.parts.get(rp)!).includes(base(rel.path)));
      if (!others) removePart(o.pkg, rel.path);
    }
  }
  return [...notDone];
}
