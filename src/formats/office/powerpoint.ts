// SPDX-License-Identifier: AGPL-3.0-only
// PowerPoint の型 P1〜P3 を見つけ、P1 を整える（設計 §5.2・docs/types-office.md）。
//   P1 ノート（整える：ノートのスライドの部品を外す。ノートだけが使っていた画像も外す）
//   P2 非表示のスライド（確認）  P3 スライドの外の図形（確認）
// PresentationML は p: と a: の頭で書くことが多いが、要素は名前の末尾（local）で見る。
import type { Finding, Severity } from "../../common/types.ts";
import { base, head, recordValues, type Opened, type Removed } from "./common.ts";
import { readRels, relsPathOf, removePart, savePackage } from "./package.ts";
import { attr, childEls, elements, local, parsePart, root, textOf, type XDoc, type XElem } from "./xml.ts";

const dec = new TextDecoder("utf-8");
const kid = (el: XElem | undefined, name: string) => (el ? childEls(el).find((c) => local(c.name) === name) : undefined);

/** 根の要素の名前（local）で、ppt/ の部品を集める */
function partsByRoot(o: Opened, name: string): Array<{ name: string; doc: XDoc }> {
  const out: Array<{ name: string; doc: XDoc }> = [];
  for (const [n, b] of o.pkg.parts) {
    if (!/^ppt\/.+\.xml$/i.test(n) || n.toLowerCase().includes("/_rels/")) continue;
    const m = /<(?![?!])([^\s/>]+)/.exec(dec.decode(b.subarray(0, 4096)));
    if (m && local(m[1]!) === name) out.push({ name: n, doc: parsePart(b) });
  }
  return out;
}

/** ノートの字（スライド番号などのフィールドの字は除く） */
function notesText(d: XDoc): string {
  const parts: string[] = [];
  const walk = (n: XElem | XDoc) => {
    for (const c of n.children) {
      if (c.type !== "el" || local(c.name) === "fld") continue;
      if (local(c.name) === "t") parts.push(textOf(c));
      else walk(c);
    }
  };
  walk(d);
  return parts.join("").trim();
}

/** 外す値打ちのあるノート（字か画像がある） */
function notesToRemove(o: Opened): Array<{ name: string; doc: XDoc; text: string; pics: number }> {
  return partsByRoot(o, "notes")
    .map((p) => ({ ...p, text: notesText(p.doc), pics: [...elements(p.doc, (e) => local(e.name) === "pic")].length }))
    .filter((p) => p.text !== "" || p.pics > 0);
}

/** 図形の位置と大きさ（spTree の直下の図形だけ。グループの中は、グループの座標なので見ない） */
function boxOf(shape: XElem): { x: number; y: number; cx: number; cy: number } | null {
  const pr = kid(shape, "spPr") ?? kid(shape, "grpSpPr");
  const xfrm = kid(pr, "xfrm") ?? kid(shape, "xfrm");
  const off = kid(xfrm, "off");
  const ext = kid(xfrm, "ext");
  if (!off || !ext) return null;
  const n = (el: XElem, k: string) => Number(attr(el, k) ?? "NaN");
  const b = { x: n(off, "x"), y: n(off, "y"), cx: n(ext, "cx"), cy: n(ext, "cy") };
  return Object.values(b).every(Number.isFinite) ? b : null;
}

export function detectPowerPoint(o: Opened): Finding[] {
  if (o.kind !== "pptx") return [];
  const out: Finding[] = [];
  const add = (typeId: string, severity: Severity, action: Finding["action"], where: string, preview?: string) =>
    out.push({ format: "pptx", typeId, severity, action, where, ...(preview ? { preview } : {}) });

  // P1
  for (const n of notesToRemove(o)) add("P1", "high", "remove", `ノート（${base(n.name)}${n.pics > 0 ? `・画像 ${n.pics}` : ""}）`, n.text ? head(n.text) : undefined);

  // P2・P3
  const sz = [...elements(parsePart(o.pkg.parts.get(o.main)!), (e) => local(e.name) === "sldSz")][0];
  const W = Number(sz && attr(sz, "cx")), H = Number(sz && attr(sz, "cy"));
  for (const { name, doc } of partsByRoot(o, "sld")) {
    const r = root(doc);
    if (attr(r, "show") === "0" || attr(r, "show") === "false") add("P2", "check", "review", `非表示のスライド（${base(name)}）`);
    if (!(W > 0 && H > 0)) continue;
    const tree = [...elements(r, (e) => local(e.name) === "spTree")][0];
    for (const s of tree ? childEls(tree) : []) {
      const b = boxOf(s);
      if (!b || !(b.x >= W || b.y >= H || b.x + b.cx <= 0 || b.y + b.cy <= 0)) continue;
      const t = textOf(s).trim();
      add("P3", "check", "review", `スライドの外の図形（${base(name)}）`, t ? head(t) : undefined);
    }
  }
  return out;
}

/** P1 を整える（o.pkg を書き換える） */
export function tidyPowerPoint(o: Opened, removeTypes: Set<string>, removed: Removed): string[] {
  if (o.kind !== "pptx" || !removeTypes.has("P1")) return [];
  const notes = notesToRemove(o);
  if (notes.length === 0) return [];
  // ノートが指していた画像など（ほかのスライドやノートのマスターを除く）
  const used = new Set<string>();
  for (const n of notes) {
    for (const r of readRels(o.pkg, n.name)) if (!r.external && !/\/(slide|notesMaster)$/i.test(r.type)) used.add(r.path);
    recordValues(removed, n.doc);
    removed.regions.push(dec.decode(o.pkg.parts.get(n.name)!));
    const rels = o.pkg.parts.get(relsPathOf(n.name));
    if (rels) removed.regions.push(dec.decode(rels));
    removePart(o.pkg, n.name);
  }
  // どこからも指されなくなった部品を外す
  const lower = (s: string) => s.toLowerCase();
  for (const p of used) {
    if (!o.pkg.parts.has(p)) continue;
    const still = [...o.pkg.parts.keys()].some((rp) => {
      if (!rp.toLowerCase().endsWith(".rels")) return false;
      const m = /^(.*?)_rels\/([^/]+)\.rels$/.exec(rp);
      const src = m ? (m[2] === "" ? m[1]! : `${m[1]}${m[2]}`) : "";
      return readRels(o.pkg, src).some((r) => !r.external && lower(r.path) === lower(p));
    });
    if (!still) removePart(o.pkg, p);
  }
  savePackage(o.pkg);
  return [];
}
