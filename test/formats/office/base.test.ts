// SPDX-License-Identifier: AGPL-3.0-only
import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { MAX_ENTRIES, OfficeError, readZip, writeZip } from "../../../src/formats/office/zip.ts";
import { attr, elements, parseXml, removeWhere, root, serializeXml, textOf, unwrapWhere } from "../../../src/formats/office/xml.ts";
import { checkIntegrity, loadPackage, readRels, removePart, savePackage } from "../../../src/formats/office/package.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const code = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof OfficeError ? e.code : String(e); } return "ok"; };
/** 中央の目録の n 番目の項目の位置 */
const cdAt = (z: Uint8Array, n: number) => { let k = -1; for (let i = 0; i + 4 <= z.length; i++) if (z[i] === 0x50 && z[i + 1] === 0x4b && z[i + 2] === 1 && z[i + 3] === 2 && ++k === n) return i; return -1; };
const put32 = (z: Uint8Array, at: number, v: number) => new DataView(z.buffer, z.byteOffset).setUint32(at, v, true);

test("readZip・writeZip：読み書きで中身が変わらない。[Content_Types].xml を先頭に書く", () => {
  const parts = new Map([["word/document.xml", enc("<w:document/>")], ["[Content_Types].xml", enc("<Types/>")], ["media/a.bin", new Uint8Array([0, 1, 2])]]);
  const z = writeZip(parts);
  const back = readZip(z);
  expect([...back.keys()][0]).toBe("[Content_Types].xml");
  for (const [k, v] of parts) expect(back.get(k)).toEqual(v);
});

test("readZip：宣言の大きさが嘘（実際より小さい）なら読めない", () => {
  const z = zipSync({ "a.xml": enc("x".repeat(1000)) });
  put32(z, cdAt(z, 0) + 24, 10);
  expect(code(() => readZip(z))).toBe("unreadable");
});

test("readZip：宣言の合計が 200MB を超えたら大きすぎる", () => {
  const z = zipSync({ "a.xml": enc("x") });
  put32(z, cdAt(z, 0) + 24, 300 * 1024 * 1024);
  expect(code(() => readZip(z))).toBe("tooBig");
});

test("readZip：部品が多すぎるなら大きすぎる", () => {
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i <= MAX_ENTRIES; i++) files[`p${i}`] = new Uint8Array(0);
  expect(code(() => readZip(zipSync(files, { level: 0 })))).toBe("tooBig");
}, 60_000);

test("readZip：../・頭の /・\\ を含む名前、同じ名前の部品、暗号化の印は読めない", () => {
  for (const name of ["../a.xml", "/a.xml", "a\\b.xml"]) expect(code(() => readZip(zipSync({ [name]: enc("x") })))).toBe("unreadable");
  const z = zipSync({ a1: enc("x"), a2: enc("y") });
  for (let i = 0; i + 2 <= z.length; i++) if (z[i] === 0x61 && z[i + 1] === 0x32) z[i + 1] = 0x31;
  expect(code(() => readZip(z))).toBe("unreadable");
  const e = zipSync({ "a.xml": enc("x") });
  const at = cdAt(e, 0);
  e[at + 8] = e[at + 8]! | 1;
  expect(code(() => readZip(e))).toBe("unreadable");
});

const SAMPLE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<w:document xmlns:w="urn:w" xmlns:r='urn:r'><!-- c --><w:body><w:p w:rsidR="00AB"><w:r><w:t xml:space="preserve">架空 &amp; &lt;字&gt; &#x41;&#66;</w:t></w:r><w:r><w:t><![CDATA[a<b]]></w:t></w:r><w:sectPr/></w:p></w:body></w:document>`;

test("parseXml・serializeXml：読み書きで字が変わらない", () => {
  expect(serializeXml(parseXml(SAMPLE))).toBe(SAMPLE);
});

test("textOf は言い換えを戻す。attr は属性の値", () => {
  const d = parseXml(SAMPLE);
  expect(textOf(root(d))).toBe("架空 & <字> ABa<b");
  const p = [...elements(root(d), (e) => e.name === "w:p")][0]!;
  expect(attr(p, "w:rsidR")).toBe("00AB");
});

test("removeWhere・unwrapWhere", () => {
  const d = parseXml(SAMPLE);
  expect(unwrapWhere(root(d), (e) => e.name === "w:r")).toBe(2);
  expect(removeWhere(root(d), (e) => e.name === "w:t" && textOf(e).includes("<b"))).toBe(1);
  expect(serializeXml(d)).toContain(`<w:p w:rsidR="00AB"><w:t xml:space="preserve">`);
  expect(serializeXml(d)).not.toContain("CDATA");
});

test("parseXml：DOCTYPE・閉じない要素・合わない閉じタグは読めない", () => {
  for (const x of [`<!DOCTYPE a [<!ENTITY e "x">]><a/>`, `<a><b></a>`, `<a>`, `<a></b>`]) expect(code(() => parseXml(x))).toBe("unreadable");
});

const CT = `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/></Types>`;
const RELS = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
const pkgParts = () => new Map([
  ["[Content_Types].xml", enc(CT)],
  ["_rels/.rels", enc(RELS(`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>`))],
  ["word/document.xml", enc(`<w:document/>`)],
  ["word/_rels/document.xml.rels", enc(RELS(`<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/><Relationship Id="rId6" Type="x/hyperlink" Target="file:///C:/a" TargetMode="External"/>`))],
  ["word/comments.xml", enc(`<w:comments/>`)],
]);

test("readRels：相対の指す先を部品の名前に直す。外を指すものは external", () => {
  const p = loadPackage(pkgParts());
  expect(readRels(p, "word/document.xml").map((r) => [r.id, r.path, r.external])).toEqual([["rId5", "word/comments.xml", false], ["rId6", "file:///C:/a", true]]);
});

test("removePart：部品・指す関係・Override を外し、checkIntegrity は空", () => {
  const p = loadPackage(pkgParts());
  expect(checkIntegrity(p)).toEqual([]);
  removePart(p, "word/comments.xml");
  expect(p.parts.has("word/comments.xml")).toBe(false);
  expect(readRels(p, "word/document.xml").map((r) => r.id)).toEqual(["rId6"]);
  expect(dec(savePackage(p).get("[Content_Types].xml")!)).not.toContain("comments");
  expect(checkIntegrity(p)).toEqual([]);
});

test("checkIntegrity：無い部品を指す関係・型の無い部品・部品の無い Override を見つける", () => {
  const parts = pkgParts();
  parts.delete("word/comments.xml");
  parts.set("word/x.bin", new Uint8Array([1]));
  expect(checkIntegrity(loadPackage(parts)).length).toBe(3);
});
