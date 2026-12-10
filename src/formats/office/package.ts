// SPDX-License-Identifier: AGPL-3.0-only
// OPC のパッケージ（[Content_Types].xml と *.rels）を扱う。ECMA-376 Part 2。
import { attr, childEls, elements, parsePart, removeWhere, root, writePart, type XDoc, type XElem } from "./xml.ts";
import { OfficeError } from "./zip.ts";

export type Pkg = { parts: Map<string, Uint8Array>; ct: XDoc };
export type Rel = { id: string; type: string; target: string; external: boolean; /** 内を指すなら部品の名前、外なら target のまま */ path: string };

export const CT_NAME = "[Content_Types].xml";

export function loadPackage(parts: Map<string, Uint8Array>): Pkg {
  const ct = parts.get(CT_NAME);
  if (!ct) throw new OfficeError("unreadable");
  return { parts, ct: parsePart(ct) };
}

/** [Content_Types].xml を書き戻した部品の一覧 */
export function savePackage(p: Pkg): Map<string, Uint8Array> {
  p.parts.set(CT_NAME, writePart(p.ct));
  return p.parts;
}

const dirOf = (part: string) => part.slice(0, part.lastIndexOf("/") + 1);
export const relsPathOf = (part: string) => (part === "" ? "_rels/.rels" : `${dirOf(part)}_rels/${part.slice(part.lastIndexOf("/") + 1)}.rels`);
const RELS_FILE = /^(.*?)_rels\/([^/]+)\.rels$/;
/** 関係の部品の名前から、その持ち主の部品（パッケージそのものは ""） */
export function sourceOfRels(relsPath: string): string | null {
  const m = RELS_FILE.exec(relsPath);
  if (!m) return null;
  return m[2] === "" ? m[1]! : `${m[1]}${m[2]}`;
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const hasPart = (p: Pkg, name: string) => [...p.parts.keys()].some((k) => same(k, name));

/** 部品から見た相対の指す先を、部品の名前にする */
export function resolveTarget(source: string, target: string): string {
  let t = target.split("#")[0]!;
  try { t = decodeURIComponent(t); } catch { /* そのまま */ }
  const segs = (t.startsWith("/") ? t.slice(1) : dirOf(source) + t).split("/");
  const out: string[] = [];
  for (const s of segs) {
    if (s === "..") out.pop();
    else if (s !== "." && s !== "") out.push(s);
  }
  return out.join("/");
}

function relsDoc(p: Pkg, part: string): XDoc | null {
  const b = p.parts.get(relsPathOf(part));
  return b ? parsePart(b) : null;
}

export function readRels(p: Pkg, part: string): Rel[] {
  const d = relsDoc(p, part);
  if (!d) return [];
  return childEls(root(d), "Relationship").map((r) => {
    const target = attr(r, "Target") ?? "";
    const external = attr(r, "TargetMode") === "External";
    return { id: attr(r, "Id") ?? "", type: attr(r, "Type") ?? "", target, external, path: external ? target : resolveTarget(part, target) };
  });
}

/** 関係を外す（pred に当てはまるもの）。外した数 */
export function removeRels(p: Pkg, part: string, pred: (r: Rel) => boolean): number {
  const d = relsDoc(p, part);
  if (!d) return 0;
  const k = removeWhere(root(d), (el) => {
    if (el.name !== "Relationship") return false;
    const target = attr(el, "Target") ?? "";
    const external = attr(el, "TargetMode") === "External";
    return pred({ id: attr(el, "Id") ?? "", type: attr(el, "Type") ?? "", target, external, path: external ? target : resolveTarget(part, target) });
  });
  if (k > 0) p.parts.set(relsPathOf(part), writePart(d));
  return k;
}

/** 部品を外す：部品・その関係の部品・それを指す関係・Override */
export function removePart(p: Pkg, name: string) {
  for (const k of [...p.parts.keys()]) if (same(k, name) || same(k, relsPathOf(name))) p.parts.delete(k);
  for (const rp of [...p.parts.keys()]) {
    const src = sourceOfRels(rp);
    if (src !== null) removeRels(p, src, (r) => !r.external && same(r.path, name));
  }
  removeWhere(root(p.ct), (el) => el.name === "Override" && same((attr(el, "PartName") ?? "").replace(/^\//, ""), name));
}

export function contentTypeOf(p: Pkg, name: string): string | undefined {
  const r = root(p.ct);
  const o = childEls(r, "Override").find((el) => same((attr(el, "PartName") ?? "").replace(/^\//, ""), name));
  if (o) return attr(o, "ContentType");
  const ext = name.slice(name.lastIndexOf(".") + 1);
  const d = childEls(r, "Default").find((el) => same(attr(el, "Extension") ?? "", ext));
  return d ? attr(d, "ContentType") : undefined;
}

/** 壊れの一覧（中身は入れない決まった文）。空なら食い違いなし */
export function checkIntegrity(p: Pkg): string[] {
  const out: string[] = [];
  for (const rp of p.parts.keys()) {
    const src = sourceOfRels(rp);
    if (src === null) continue;
    for (const r of readRels(p, src)) if (!r.external && !hasPart(p, r.path)) out.push(`関係が無い部品を指しています（${rp}）`);
  }
  for (const name of p.parts.keys()) if (name !== CT_NAME && !contentTypeOf(p, name)) out.push(`型の決まっていない部品があります（${name}）`);
  for (const o of elements(root(p.ct), (el: XElem) => el.name === "Override")) {
    const name = (attr(o, "PartName") ?? "").replace(/^\//, "");
    if (!hasPart(p, name)) out.push(`無い部品の型が書かれています（${name}）`);
  }
  return out;
}
