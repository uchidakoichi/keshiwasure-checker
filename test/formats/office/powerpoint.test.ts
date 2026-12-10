// SPDX-License-Identifier: AGPL-3.0-only
// PowerPoint の型（P1〜P3）（計画 第5段 Task 6）。中身はすべて架空。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import { openOffice } from "../../../src/formats/office/common.ts";
import { pptxHandler } from "../../../src/formats/office/index.ts";
import { checkIntegrity } from "../../../src/formats/office/package.ts";
import { readZip } from "../../../src/formats/office/zip.ts";
import { buildExifPayload, buildJpeg } from "../../helpers/jpeg-builder.ts";
import { buildPptx, NS, override, rel, textShape } from "../../helpers/office-builder.ts";

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const T = "application/vnd.openxmlformats-officedocument.presentationml.";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const all = (b: Uint8Array) => [...readZip(b).entries()].filter(([n]) => !/\.(jpe?g|png)$/i.test(n)).map(([, v]) => dec(v)).join("\n");
const of = <F extends { typeId: string }>(f: F[], id: string) => f.filter((x) => x.typeId === id);
const tidy = (b: Uint8Array, types: string[]) => pptxHandler.tidy(b, new Set(types), { keepOrientation: true });

const notes = (body: string) => `${XML}<p:notes xmlns:a="${NS.a}" xmlns:r="${R}" xmlns:p="${NS.p}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld></p:notes>`;
const notesText = (text: string) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
const slideNumber = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="sn"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="2"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:fld id="{00000000-0000-0000-0000-000000000001}" type="slidenum"><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp>`;
const notesPic = `<p:pic><p:nvPicPr><p:cNvPr id="4" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

/** ノートの付いたスライド。picture：ノートに画像を貼る（その画像はノートだけが使う） */
const withNotes = (body: string, picture = false) => buildPptx({
  parts: {
    "ppt/notesSlides/notesSlide1.xml": notes(body + (picture ? notesPic : "")),
    ...(picture ? { "ppt/media/image9.jpeg": buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] }) } : {}),
  },
  types: [override("ppt/notesSlides/notesSlide1.xml", `${T}notesSlide+xml`)],
  rels: {
    "ppt/slides/slide1.xml": [rel("rIdN", "notesSlide", "../notesSlides/notesSlide1.xml")],
    "ppt/notesSlides/notesSlide1.xml": [rel("rIdS", "slide", "../slides/slide1.xml"), ...(picture ? [rel("rIdImg", "image", "../media/image9.jpeg")] : [])],
  },
});

test("P1：字のあるノートを外す。ノートだけが使っていた画像も外れ、スライドの関係も外れる", async () => {
  const b = withNotes(notesText("架空の発表メモ") + slideNumber, true);
  const f = of((await pptxHandler.inspect(b)).findings, "P1");
  expect(f.map((x) => [x.action, x.severity, x.where, x.preview])).toEqual([["remove", "high", "ノート（notesSlide1.xml・画像 1）", "架空の発表メモ"]]);
  const t = await tidy(b, ["P1"]);
  const parts = readZip(t.bytes);
  expect(parts.has("ppt/notesSlides/notesSlide1.xml")).toBe(false);
  expect(parts.has("ppt/media/image9.jpeg")).toBe(false);
  const text = all(t.bytes);
  for (const v of ["架空の発表メモ", "notesSlide1", "image9"]) expect(text).not.toContain(v);
  expect(t.counts.find((x) => x.typeId === "P1")).toMatchObject({ before: 1, after: 0 });
  expect(checkIntegrity(openOffice(t.bytes, "pptx").pkg)).toEqual([]);
});

test("P1：スライド番号だけのノートは出さず、外さない", async () => {
  const b = withNotes(slideNumber);
  expect(of((await pptxHandler.inspect(b)).findings, "P1")).toEqual([]);
  const t = await tidy(b, ["O1"]);
  expect(readZip(t.bytes).has("ppt/notesSlides/notesSlide1.xml")).toBe(true);
});

test("P1：スライドでも使っている画像は残す", async () => {
  const pic = `<p:pic><p:nvPicPr><p:cNvPr id="5" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImg2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  const b = buildPptx({
    slide: pic,
    parts: { "ppt/notesSlides/notesSlide1.xml": notes(notesText("架空の発表メモ") + notesPic), "ppt/media/image9.jpeg": buildJpeg() },
    types: [override("ppt/notesSlides/notesSlide1.xml", `${T}notesSlide+xml`)],
    rels: {
      "ppt/slides/slide1.xml": [rel("rIdN", "notesSlide", "../notesSlides/notesSlide1.xml"), rel("rIdImg2", "image", "../media/image9.jpeg")],
      "ppt/notesSlides/notesSlide1.xml": [rel("rIdS", "slide", "../slides/slide1.xml"), rel("rIdImg", "image", "../media/image9.jpeg")],
    },
  });
  const t = await tidy(b, ["P1"]);
  expect(readZip(t.bytes).has("ppt/media/image9.jpeg")).toBe(true);
  expect(checkIntegrity(openOffice(t.bytes, "pptx").pkg)).toEqual([]);
});

test("P1 の印を外すと、ノートは残し kept にする", async () => {
  const t = await tidy(withNotes(notesText("架空の発表メモ")), ["O1"]);
  expect(t.counts.find((x) => x.typeId === "P1")).toMatchObject({ before: 1, after: 1, kept: true });
  expect(all(t.bytes)).toContain("架空の発表メモ");
});

test("P2：非表示のスライドは確認", async () => {
  const f = (await pptxHandler.inspect(buildPptx({ slideAttrs: `show="0"` }))).findings;
  expect(of(f, "P2").map((x) => [x.action, x.where])).toEqual([["review", "非表示のスライド（slide1.xml）"]]);
  expect(of((await pptxHandler.inspect(buildPptx())).findings, "P2")).toEqual([]);
});

test("P3：スライドの外にすっかり出た図形だけを確認に出す（はみ出しは出さない）", async () => {
  const slide = textShape(2, "見える") + textShape(3, "架空の右の外", 9200000, 100000) + textShape(4, "架空の上の外", 100000, -500000) + textShape(5, "はみ出し", 8000000, 100000);
  const f = of((await pptxHandler.inspect(buildPptx({ slide }))).findings, "P3");
  expect(f.map((x) => [x.action, x.preview])).toEqual([["review", "架空の右の外"], ["review", "架空の上の外"]]);
});

test("app の流れ：ノートのある pptx を整えると ok", async () => {
  const s = await inspectFile("架空.pptx", withNotes(notesText("架空の発表メモ"), true));
  expect([...s.removeTypes].sort()).toEqual(["O1", "O4", "P1"]); // ノートの画像に撮影情報（O4）もある
  const t = await tidyFile(s, true);
  expect(t.tidyError).toBeUndefined();
  expect(t.result?.ok).toBe(true);
});

/** LibreOffice（無ければ飛ばす） */
const soffice = (() => { try { execFileSync("soffice", ["--version"], { stdio: "ignore", timeout: 60000 }); return true; } catch { return false; } })();

test.skipIf(!soffice)("ノートを外した pptx を LibreOffice で開ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kc-p1-"));
  try {
    const t = await tidy(withNotes(notesText("架空の発表メモ"), true), ["O1", "P1"]);
    writeFileSync(join(dir, "notes.pptx"), t.bytes);
    execFileSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, join(dir, "notes.pptx")], { stdio: "ignore", timeout: 120000 });
    expect(readFileSync(join(dir, "notes.pdf")).subarray(0, 5).toString()).toBe("%PDF-");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 240000);
