// SPDX-License-Identifier: AGPL-3.0-only
// Office の部品の XML を読み書きする小さな部品（DOMParser を使わない。Node のテストと Worker で動かすため）。
// 字（言い換えのまま）・属性の値・名前空間の宣言・コメント・処理命令は、読んだ形のまま書き戻す。
// DOCTYPE（実体の宣言）は扱わず、読めないとする。
import { OfficeError } from "./zip.ts";

export type XAttr = { name: string; /** 引用符を含む、書かれたままの値 */ raw: string };
export type XElem = { type: "el"; name: string; attrs: XAttr[]; children: XNode[]; selfClose: boolean };
/** raw：書かれたままの字（`&amp;` などの言い換えや CDATA を含む） */
export type XText = { type: "text"; raw: string };
/** コメント・処理命令（xml 宣言を含む） */
export type XOther = { type: "other"; raw: string };
export type XNode = XElem | XText | XOther;
export type XDoc = { children: XNode[] };

const ATTR = /\s+([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/y;
const NAME = /[^\s/>]+/y;

export function parseXml(text: string): XDoc {
  const doc: XDoc = { children: [] };
  const stack: Array<XElem | XDoc> = [doc];
  const top = () => stack[stack.length - 1]!;
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) { pushText(top(), text.slice(i)); break; }
    if (lt > i) pushText(top(), text.slice(i, lt));
    if (text.startsWith("<!--", lt)) i = other(top(), text, lt, "-->");
    else if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt);
      if (end < 0) throw new OfficeError("unreadable");
      pushText(top(), text.slice(lt, end + 3));
      i = end + 3;
    } else if (text.startsWith("<?", lt)) i = other(top(), text, lt, "?>");
    else if (text.startsWith("<!", lt)) throw new OfficeError("unreadable"); // DOCTYPE など
    else if (text[lt + 1] === "/") {
      const end = text.indexOf(">", lt);
      if (end < 0) throw new OfficeError("unreadable");
      const name = text.slice(lt + 2, end).trim();
      const cur = top();
      if (!("name" in cur) || cur.name !== name) throw new OfficeError("unreadable");
      stack.pop();
      i = end + 1;
    } else {
      NAME.lastIndex = lt + 1;
      const m = NAME.exec(text);
      if (!m) throw new OfficeError("unreadable");
      const el: XElem = { type: "el", name: m[0], attrs: [], children: [], selfClose: false };
      let j = NAME.lastIndex;
      for (;;) {
        ATTR.lastIndex = j;
        const a = ATTR.exec(text);
        if (!a) break;
        el.attrs.push({ name: a[1]!, raw: a[2]! });
        j = ATTR.lastIndex;
      }
      while (j < text.length && /\s/.test(text[j]!)) j++;
      if (text.startsWith("/>", j)) { el.selfClose = true; j += 2; }
      else if (text[j] === ">") j += 1;
      else throw new OfficeError("unreadable");
      childrenOf(top()).push(el);
      if (!el.selfClose) stack.push(el);
      i = j;
    }
  }
  if (stack.length !== 1) throw new OfficeError("unreadable");
  return doc;
}

const childrenOf = (n: XElem | XDoc) => n.children;
function pushText(parent: XElem | XDoc, raw: string) {
  if (raw) parent.children.push({ type: "text", raw });
}
function other(parent: XElem | XDoc, text: string, lt: number, close: string): number {
  const end = text.indexOf(close, lt);
  if (end < 0) throw new OfficeError("unreadable");
  parent.children.push({ type: "other", raw: text.slice(lt, end + close.length) });
  return end + close.length;
}

export function serializeXml(doc: XDoc | XElem): string {
  const out: string[] = [];
  const walk = (n: XNode) => {
    if (n.type !== "el") { out.push(n.raw); return; }
    out.push("<", n.name);
    for (const a of n.attrs) out.push(" ", a.name, "=", a.raw);
    if (n.selfClose && n.children.length === 0) { out.push("/>"); return; }
    out.push(">");
    for (const c of n.children) walk(c);
    out.push("</", n.name, ">");
  };
  if ("type" in doc) walk(doc);
  else for (const c of doc.children) walk(c);
  return out.join("");
}

/** 根の要素 */
export function root(doc: XDoc): XElem {
  const r = doc.children.find((c): c is XElem => c.type === "el");
  if (!r) throw new OfficeError("unreadable");
  return r;
}

/** 名前空間の頭を除いた名前（w:p → p） */
export const local = (name: string) => name.slice(name.indexOf(":") + 1);

/** 子孫の要素を、文書の順に（自分は含めない） */
export function* elements(n: XElem | XDoc, pred: (e: XElem) => boolean = () => true): Generator<XElem> {
  for (const c of n.children) {
    if (c.type !== "el") continue;
    if (pred(c)) yield c;
    yield* elements(c, pred);
  }
}

export const childEls = (n: XElem, name?: string) => n.children.filter((c): c is XElem => c.type === "el" && (name === undefined || c.name === name));

export function unescapeXml(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/g, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "amp" ? "&" : e === "quot" ? '"' : e === "apos" ? "'" :
    String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
}
export const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function attr(el: XElem, name: string): string | undefined {
  const a = el.attrs.find((x) => x.name === name);
  return a ? unescapeXml(a.raw.slice(1, -1)) : undefined;
}
export function setAttr(el: XElem, name: string, value: string) {
  const raw = `"${escapeXml(value)}"`;
  const a = el.attrs.find((x) => x.name === name);
  if (a) a.raw = raw;
  else el.attrs.push({ name, raw });
}
/** 属性を外し、外した数を返す */
export function removeAttrs(el: XElem, pred: (name: string) => boolean): number {
  const before = el.attrs.length;
  el.attrs = el.attrs.filter((a) => !pred(a.name));
  return before - el.attrs.length;
}

/** 字（言い換えを戻し、CDATA の中身も含める） */
export function textOf(n: XNode | XDoc): string {
  if ("type" in n) {
    if (n.type === "text") return n.raw.startsWith("<![CDATA[") ? n.raw.slice(9, -3) : unescapeXml(n.raw);
    if (n.type === "other") return "";
  }
  return n.children.map(textOf).join("");
}

/** 当てはまる子孫の要素を中身ごと外し、外した数を返す（外した要素の中は見ない） */
export function removeWhere(n: XElem | XDoc, pred: (e: XElem) => boolean): number {
  let k = 0;
  n.children = n.children.filter((c) => {
    if (c.type !== "el") return true;
    if (pred(c)) { k++; return false; }
    k += removeWhere(c, pred);
    return true;
  });
  return k;
}

/** 当てはまる子孫の要素を外し、中身をその場に残す。外した数を返す */
export function unwrapWhere(n: XElem | XDoc, pred: (e: XElem) => boolean): number {
  let k = 0;
  const next: XNode[] = [];
  for (const c of n.children) {
    if (c.type !== "el") { next.push(c); continue; }
    k += unwrapWhere(c, pred);
    if (pred(c)) { k++; next.push(...c.children); } else next.push(c);
  }
  n.children = next;
  return k;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
/** 部品のバイトを XML として読む。UTF-8 だけを扱う（UTF-16 の部品は読めないとする） */
export function parsePart(b: Uint8Array): XDoc {
  let s: string;
  try {
    s = utf8.decode(b);
  } catch {
    throw new OfficeError("unreadable");
  }
  return parseXml(s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
}
export const writePart = (d: XDoc) => new TextEncoder().encode(serializeXml(d));
