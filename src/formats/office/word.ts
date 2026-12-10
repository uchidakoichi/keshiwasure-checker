// SPDX-License-Identifier: AGPL-3.0-only
// Word の型 W1〜W4 を見つけ、整える（設計 §5.2・docs/types-office.md）。
//   W1 変更履歴（整える＝すべて承認）  W2 隠し文字（整える。スタイルで隠した字は確認）
//   W3 編集の識別子・文書変数（整える）  W4 ヘッダー・フッター（確認）
// Word は WordprocessingML の頭を w: で書く。w: 以外の頭で書かれた部品は、ここでは扱わない（O 型と字の検査は効く）。
import type { Finding, Severity } from "../../common/types.ts";
import { addValue, base, head, recordValues, type Opened, type Removed } from "./common.ts";
import { attr, childEls, elements, local, parsePart, removeAttrs, removeWhere, root, serializeXml, textOf, unwrapWhere, writePart, type XDoc, type XElem } from "./xml.ts";

/** Word の XML の部品（本文・ヘッダー・フッター・脚注・コメント・スタイル・番号・設定。用語集の中も） */
function wordParts(o: Opened): Array<{ name: string; doc: XDoc }> {
  const out: Array<{ name: string; doc: XDoc }> = [];
  for (const [name, b] of o.pkg.parts) {
    if (!/^word\/(glossary\/)?[^/]+\.xml$/i.test(name)) continue;
    const d = parsePart(b);
    if (root(d).name.startsWith("w:")) out.push({ name, doc: d });
  }
  return out;
}

/** 中身を残して印を外す変更（挿入・移動先） */
const KEEP = new Set(["w:ins", "w:moveTo"]);
/** 中身ごと外す変更（削除・移動元） */
const DROP = new Set(["w:del", "w:moveFrom"]);
/** 書式などの変更の記録（記録だけ外す。今の書式は残る） */
const PR_CHANGE = new Set(["w:rPrChange", "w:pPrChange", "w:sectPrChange", "w:tblPrChange", "w:tblPrExChange", "w:trPrChange", "w:tcPrChange", "w:tblGridChange", "w:numberingChange"]);
/** 表のセルの変更の印 */
const CELL_CHANGE = new Set(["w:cellIns", "w:cellDel", "w:cellMerge"]);
/** 範囲の印（字は入っていない） */
const RANGE_MARKS = /^w:(moveFrom|moveTo|customXmlIns|customXmlDel|customXmlMoveFrom|customXmlMoveTo)Range(Start|End)$/;
const COUNTED = new Set([...KEEP, ...DROP, ...PR_CHANGE, ...CELL_CHANGE]);

const isOn = (el: XElem) => !["false", "0", "off"].includes((attr(el, "w:val") ?? "true").toLowerCase());
const child = (el: XElem, name: string) => childEls(el, name)[0];
/** 段落の記号の削除・挿入（w:pPr/w:rPr/w:del・w:ins） */
const isParaMark = (path: XElem[]) => path.length >= 2 && path[path.length - 1]!.name === "w:rPr" && path[path.length - 2]!.name === "w:pPr";

/** 変更の要素を、親のたどりと一緒に文書の順に */
function* changes(n: XElem | XDoc, path: XElem[] = []): Generator<{ el: XElem; path: XElem[] }> {
  for (const c of n.children) {
    if (c.type !== "el") continue;
    if (COUNTED.has(c.name)) yield { el: c, path };
    if (!PR_CHANGE.has(c.name)) yield* changes(c, [...path, c]);
  }
}

/** 削除された表の行（w:trPr に w:del） */
const isDeletedRow = (el: XElem) => el.name === "w:tr" && !!child(el, "w:trPr") && !!child(child(el, "w:trPr")!, "w:del");

/** 直接 w:vanish の付いた run（字のあるもの。フィールドの区切りを含むものは外すと壊れるので除く） */
function isHiddenRun(el: XElem): boolean {
  if (el.name !== "w:r") return false;
  const pr = child(el, "w:rPr");
  const v = pr && child(pr, "w:vanish");
  return !!v && isOn(v) && !!textOf(el).trim() && ![...elements(el, (e) => e.name === "w:fldChar")].length;
}

/** スタイルで隠した字のスタイルの ID */
function hiddenStyles(parts: Array<{ name: string; doc: XDoc }>): Set<string> {
  const ids = new Set<string>();
  const styles = parts.find((p) => local(root(p.doc).name) === "styles");
  if (!styles) return ids;
  for (const s of childEls(root(styles.doc), "w:style")) {
    const pr = child(s, "w:rPr");
    const v = pr && child(pr, "w:vanish");
    const id = attr(s, "w:styleId");
    if (v && isOn(v) && id) ids.add(id);
  }
  return ids;
}

const rsidAttr = (name: string) => name.startsWith("w:rsid");
function rsidCount(d: XDoc): number {
  let n = 0;
  for (const el of elements(d)) {
    if (el.name === "w:rsid" || el.name === "w:rsids") n++;
    n += el.attrs.filter((a) => rsidAttr(a.name)).length;
  }
  return n;
}

export function detectWord(o: Opened): Finding[] {
  if (o.kind !== "docx") return [];
  const out: Finding[] = [];
  const add = (typeId: string, severity: Severity, action: Finding["action"], where: string, preview?: string) =>
    out.push({ format: "docx", typeId, severity, action, where, ...(preview ? { preview } : {}) });
  const parts = wordParts(o);
  const hidden = hiddenStyles(parts);
  for (const { name, doc } of parts) {
    const b = base(name);
    // W1
    for (const { el } of changes(doc)) {
      const t = textOf(el).trim();
      add("W1", DROP.has(el.name) ? "high" : "check", "remove", `変更履歴（${b}）`, t ? head(t) : undefined);
    }
    // W2
    for (const el of elements(doc, isHiddenRun)) add("W2", "high", "remove", `隠し文字（${b}）`, head(textOf(el)));
    if (hidden.size > 0 && local(root(doc).name) !== "styles") {
      for (const el of elements(doc, (e) => e.name === "w:r" || e.name === "w:p")) {
        const pr = child(el, el.name === "w:r" ? "w:rPr" : "w:pPr");
        const st = pr && child(pr, el.name === "w:r" ? "w:rStyle" : "w:pStyle");
        const id = st && attr(st, "w:val");
        if (id && hidden.has(id) && textOf(el).trim()) add("W2", "check", "review", `スタイルで隠した字（${b}）`, head(textOf(el)));
      }
    }
    // W3
    const n = rsidCount(doc);
    if (n > 0) add("W3", "info", "remove", `編集の識別子（${b}・${n} 個）`);
    for (const dv of elements(doc, (e) => e.name === "w:docVar")) add("W3", "check", "remove", `文書変数（${b}）`, head(attr(dv, "w:name") ?? ""));
    // W4
    const r = local(root(doc).name);
    if ((r === "hdr" || r === "ftr") && textOf(doc).trim()) add("W4", "check", "review", `${r === "hdr" ? "ヘッダー" : "フッター"}（${b}）`, head(textOf(doc)));
  }
  return out;
}

/** 要素の開きタグ（中身を除く）。属性に書き手の名前が入るので、残り探しの「外した所」に使う */
const startTag = (el: XElem) => serializeXml({ ...el, children: [], selfClose: true });
function recordAttrs(r: Removed, el: XElem) {
  for (const k of ["w:author", "w:initials"]) addValue(r, attr(el, k));
}

/** 整える（o.pkg の Word の部品を書き換える）。片付けられなかった所は notDone に決まった文で返す */
export function tidyWord(o: Opened, removeTypes: Set<string>, removed: Removed): string[] {
  if (o.kind !== "docx") return [];
  const notDone = new Set<string>();
  for (const { name, doc } of wordParts(o)) {
    let changed = false;

    if (removeTypes.has("W1")) {
      // 1. 削除された表の行は、行ごと外す
      changed = removeWhere(doc, (e) => {
        if (!isDeletedRow(e)) return false;
        recordValues(removed, e);
        removed.regions.push(serializeXml(e));
        return true;
      }) > 0 || changed;
      for (const { el, path } of changes(doc)) {
        if (el.name === "w:del" && isParaMark(path)) notDone.add("段落の記号の削除は、印だけ外しました（段落はつないでいません）。");
        if (el.name === "w:cellDel") notDone.add("表のセルの削除は、印だけ外しました（セルは残っています）。");
      }
      // 2. 削除・移動元・書式の変更の記録・セルの印・範囲の印は、中身ごと外す
      changed = removeWhere(doc, (e) => {
        if (DROP.has(e.name) || PR_CHANGE.has(e.name) || CELL_CHANGE.has(e.name)) {
          recordAttrs(removed, e);
          recordValues(removed, e);
          removed.regions.push(serializeXml(e));
          return true;
        }
        return RANGE_MARKS.test(e.name);
      }) > 0 || changed;
      // 3. 挿入・移動先は、中身を残して印を外す
      changed = unwrapWhere(doc, (e) => {
        if (!KEEP.has(e.name)) return false;
        recordAttrs(removed, e);
        removed.regions.push(startTag(e));
        return true;
      }) > 0 || changed;
    }

    if (removeTypes.has("W2")) {
      changed = removeWhere(doc, (e) => {
        if (!isHiddenRun(e)) return false;
        recordValues(removed, e);
        removed.regions.push(serializeXml(e));
        return true;
      }) > 0 || changed;
    }

    if (removeTypes.has("W3")) {
      for (const el of elements(doc)) if (removeAttrs(el, rsidAttr) > 0) changed = true;
      changed = removeWhere(doc, (e) => {
        if (e.name === "w:rsid" || e.name === "w:rsids") return true;
        if (e.name !== "w:docVars") return false;
        for (const dv of elements(e)) { addValue(removed, attr(dv, "w:name")); addValue(removed, attr(dv, "w:val")); }
        removed.regions.push(serializeXml(e));
        return true;
      }) > 0 || changed;
    }

    if (changed) o.pkg.parts.set(name, writePart(doc));
  }
  return [...notDone];
}
