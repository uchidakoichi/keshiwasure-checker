// SPDX-License-Identifier: AGPL-3.0-only
// Excel の型（X1〜X6）と、メモの図（VML）（計画 第5段 Task 5）。中身はすべて架空。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import { openOffice } from "../../../src/formats/office/common.ts";
import { xlsxHandler } from "../../../src/formats/office/index.ts";
import { checkIntegrity } from "../../../src/formats/office/package.ts";
import { readZip } from "../../../src/formats/office/zip.ts";
import { buildXlsx, noteVml, NS, override, rel } from "../../helpers/office-builder.ts";

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const T = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const all = (b: Uint8Array) => [...readZip(b).values()].map(dec).join("\n");
const of = <F extends { typeId: string }>(f: F[], id: string) => f.filter((x) => x.typeId === id);
const tidy = (b: Uint8Array, types: string[]) => xlsxHandler.tidy(b, new Set(types), { keepOrientation: true });
const cell = (r: string, text: string, s?: number) => `<c r="${r}" t="inlineStr"${s !== undefined ? ` s="${s}"` : ""}><is><t>${text}</t></is></c>`;

test("X1：非表示のシートは確認。Excel の画面から戻せない形は重く出す", async () => {
  const b = buildXlsx({
    sheets: `<sheet name="Sheet1" sheetId="1" r:id="rIdS1"/><sheet name="架空の裏" sheetId="2" state="hidden" r:id="rIdS1"/><sheet name="架空の奥" sheetId="3" state="veryHidden" r:id="rIdS1"/>`,
  });
  const f = of((await xlsxHandler.inspect(b)).findings, "X1");
  expect(f.map((x) => [x.action, x.severity, x.preview])).toEqual([["review", "check", "架空の裏"], ["review", "high", "架空の奥"]]);
});

test("X2：非表示の行・列をシートごとに数える", async () => {
  const b = buildXlsx({ sheet: `<cols><col min="2" max="3" width="9" hidden="1"/><col min="4" max="4" width="9"/></cols><sheetData><row r="1">${cell("A1", "見える")}</row><row r="2" hidden="1">${cell("A2", "架空の隠した行")}</row><row r="3" hidden="0"/></sheetData>` });
  const f = of((await xlsxHandler.inspect(b)).findings, "X2");
  expect(f.map((x) => [x.action, x.where])).toEqual([["review", "非表示の行・列（sheet1.xml・行 1・列の範囲 1）"]]);
});

test("X3：外部参照は確認。参照先のパスを見せ、O5 のリンクとは数えない", async () => {
  const b = buildXlsx({
    parts: { "xl/externalLinks/externalLink1.xml": `${XML}<externalLink xmlns="${NS.x}" xmlns:r="${R}"><externalBook r:id="rId1"><sheetNames><sheetName val="架空"/></sheetNames></externalBook></externalLink>` },
    types: [override("xl/externalLinks/externalLink1.xml", `${T}externalLink+xml`)],
    rels: {
      "xl/workbook.xml": [rel("rIdE", "externalLink", "externalLinks/externalLink1.xml")],
      "xl/externalLinks/externalLink1.xml": [rel("rId1", "externalLinkPath", "file:///\\\\kasou-server\\share\\架空の元.xlsx", true)],
    },
  });
  const f = (await xlsxHandler.inspect(b)).findings;
  expect(of(f, "X3").map((x) => [x.action, x.preview])).toEqual([["review", "file:///\\\\kasou-server\\share\\架空の元.xlsx"]]);
  expect(of(f, "O5")).toEqual([]);
});

test("X5：非表示の名前・外部を指す名前・データ接続は確認。決まった名前（印刷範囲）は出さない", async () => {
  const b = buildXlsx({
    workbookExtra: `<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Sheet1!$A$1:$B$2</definedName><definedName name="架空の隠し名" hidden="1">Sheet1!$A$1</definedName><definedName name="架空の外">[1]Sheet1!$A$1</definedName><definedName name="ふつう">Sheet1!$A$1</definedName></definedNames>`,
    parts: { "xl/connections.xml": `${XML}<connections xmlns="${NS.x}"><connection id="1" name="架空の接続" type="1" refreshedVersion="6"><dbPr connection="DSN=kasou;UID=kasou" command="SELECT 1"/></connection></connections>` },
    types: [override("xl/connections.xml", `${T}connections+xml`)],
    rels: { "xl/workbook.xml": [rel("rIdC", "connections", "connections.xml")] },
  });
  const f = of((await xlsxHandler.inspect(b)).findings, "X5");
  expect(f.map((x) => x.where)).toEqual(["名前の定義（非表示）", "名前の定義（外部を指す）", "データ接続（connections.xml）"]);
  expect(f.every((x) => x.action === "review")).toBe(true);
});

const STYLES = `${XML}<styleSheet xmlns="${NS.x}">`
  + `<numFmts count="1"><numFmt numFmtId="164" formatCode=";;;"/></numFmts>`
  + `<fonts count="3"><font><sz val="11"/></font><font><color rgb="FFFFFFFF"/></font><font><color rgb="FFFFFF00"/></font></fonts>`
  + `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills>`
  + `<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>`
  + `<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="164" fontId="0" fillId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0"/><xf numFmtId="0" fontId="2" fillId="2"/><xf numFmtId="0" fontId="2" fillId="0"/></cellXfs>`
  + `</styleSheet>`;

test("X6：表示形式 ;;;・白の字（塗りなし）・塗りと同じ色の字のセルを数える。値の無いセルと、色の違うセルは数えない", async () => {
  const b = buildXlsx({
    sheet: `<sheetData><row r="1">${cell("A1", "見える")}${cell("B1", "架空1", 1)}${cell("C1", "架空2", 2)}${cell("D1", "架空3", 3)}${cell("E1", "黄の字", 4)}<c r="F1" s="2"/></row></sheetData>`,
    parts: { "xl/styles.xml": STYLES },
    types: [override("xl/styles.xml", `${T}styles+xml`)],
    rels: { "xl/workbook.xml": [rel("rIdSt", "styles", "styles.xml")] },
  });
  const f = of((await xlsxHandler.inspect(b)).findings, "X6");
  expect(f.map((x) => [x.action, x.where])).toEqual([["review", "見えない書式のセル（sheet1.xml・3 個）"]]);
});

/** ピボットの定義と記録（記録には、元の表から消した行の値も入っている） */
const pivot = () => buildXlsx({
  workbookExtra: `<pivotCaches><pivotCache cacheId="1" r:id="rIdPc"/></pivotCaches>`,
  parts: {
    "xl/pivotCache/pivotCacheDefinition1.xml": `${XML}<pivotCacheDefinition xmlns="${NS.x}" xmlns:r="${R}" r:id="rId1" refreshedBy="架空 担当" refreshedVersion="6" recordCount="2"><cacheSource type="worksheet"><worksheetSource ref="A1:B3" sheet="Sheet1"/></cacheSource><cacheFields count="2"><cacheField name="名前" numFmtId="0"><sharedItems><s v="架空 一郎"/><s v="架空 二郎"/></sharedItems></cacheField><cacheField name="額" numFmtId="0"><sharedItems containsNumber="1" containsInteger="1" minValue="10" maxValue="20"/></cacheField></cacheFields></pivotCacheDefinition>`,
    "xl/pivotCache/pivotCacheRecords1.xml": `${XML}<pivotCacheRecords xmlns="${NS.x}" count="2"><r><x v="0"/><n v="10"/></r><r><x v="1"/><n v="20"/></r><r><s v="架空の消した行"/><n v="30"/></r></pivotCacheRecords>`,
  },
  types: [override("xl/pivotCache/pivotCacheDefinition1.xml", `${T}pivotCacheDefinition+xml`), override("xl/pivotCache/pivotCacheRecords1.xml", `${T}pivotCacheRecords+xml`)],
  rels: {
    "xl/workbook.xml": [rel("rIdPc", "pivotCacheDefinition", "pivotCache/pivotCacheDefinition1.xml")],
    "xl/pivotCache/pivotCacheDefinition1.xml": [rel("rId1", "pivotCacheRecords", "pivotCacheRecords1.xml")],
  },
});

test("X4：ピボットの記録を外し、定義に refreshOnLoad を付ける。定義に残る値は確認に残す", async () => {
  const b = pivot();
  const f = of((await xlsxHandler.inspect(b)).findings, "X4");
  expect(f.map((x) => x.action)).toEqual(["remove", "review"]);
  const t = await tidy(b, ["X4"]);
  const parts = readZip(t.bytes);
  expect(parts.has("xl/pivotCache/pivotCacheRecords1.xml")).toBe(false);
  const def = dec(parts.get("xl/pivotCache/pivotCacheDefinition1.xml")!);
  expect(def).toContain('refreshOnLoad="1"');
  expect(def).not.toContain('r:id="rId1"');
  // id を外したら saveData="0" にする（MS-OI29500 18.10.1.67：saveData が 1 なら id は空にできない。Excel が修復を求める）
  expect(def).toContain('saveData="0"');
  expect(all(t.bytes)).not.toContain("架空の消した行");
  expect(all(t.bytes)).not.toContain("pivotCacheRecords1");
  expect(t.counts.find((x) => x.typeId === "X4")).toMatchObject({ before: 1, after: 0, reviewAfter: 1 });
  expect(checkIntegrity(openOffice(t.bytes, "xlsx").pkg)).toEqual([]);
});

test("X4 の印を外すと、記録は残し kept にする", async () => {
  const t = await tidy(pivot(), ["O1"]);
  expect(t.counts.find((x) => x.typeId === "X4")).toMatchObject({ before: 1, after: 1, kept: true });
  expect(readZip(t.bytes).has("xl/pivotCache/pivotCacheRecords1.xml")).toBe(true);
});

const withNotes = (vml: string) => buildXlsx({
  sheet: `<sheetData><row r="1">${cell("A1", "架空の値")}</row></sheetData><legacyDrawing r:id="rIdV"/>`,
  parts: {
    "xl/comments1.xml": `${XML}<comments xmlns="${NS.x}"><authors><author>架空 係長</author></authors><commentList><comment ref="A1" authorId="0"><text><t>架空のメモ</t></text></comment></commentList></comments>`,
    "xl/drawings/vmlDrawing1.vml": vml,
  },
  types: [override("xl/comments1.xml", `${T}comments+xml`), `<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>`],
  rels: { "xl/worksheets/sheet1.xml": [rel("rIdCm", "comments", "../comments1.xml"), rel("rIdV", "vmlDrawing", "../drawings/vmlDrawing1.vml")] },
});

test("O2：メモの図にボタンなどほかの図形もあれば、図は外さずに知らせる（メモの字は外す）", async () => {
  const t = await tidy(withNotes(noteVml(["Note", "Button"])), ["O2"]);
  expect(t.notDone).toEqual(["Excel のメモの図（VML）にほかの図形も入っているため、メモの図は外していません。"]);
  expect(readZip(t.bytes).has("xl/drawings/vmlDrawing1.vml")).toBe(true);
  expect(all(t.bytes)).not.toContain("架空のメモ");
  expect(checkIntegrity(openOffice(t.bytes, "xlsx").pkg)).toEqual([]);
});

test("app の流れ：ピボットの記録とメモのある xlsx を整えると ok", async () => {
  const s = await inspectFile("架空.xlsx", withNotes(noteVml()));
  expect([...s.removeTypes].sort()).toEqual(["O1", "O2"]);
  const t = await tidyFile(s, true);
  expect(t.tidyError).toBeUndefined();
  expect(t.result?.ok).toBe(true);
  const p = await inspectFile("架空.xlsx", pivot());
  const tp = await tidyFile(p, true);
  expect(tp.result?.ok).toBe(true);
});

/** LibreOffice（無ければ飛ばす） */
const soffice = (() => { try { execFileSync("soffice", ["--version"], { stdio: "ignore", timeout: 60000 }); return true; } catch { return false; } })();

test.skipIf(!soffice)("X4 とメモを整えた xlsx を LibreOffice で開ける", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kc-x4-"));
  try {
    for (const [name, b] of [["pivot", pivot()], ["notes", withNotes(noteVml())]] as const) {
      const t = await tidy(b, ["O2", "X4"]);
      writeFileSync(join(dir, `${name}.xlsx`), t.bytes);
      execFileSync("soffice", ["--headless", "--convert-to", "csv", "--outdir", dir, join(dir, `${name}.xlsx`)], { stdio: "ignore", timeout: 120000 });
      expect(readFileSync(join(dir, `${name}.csv`), "utf8")).toContain("架空");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 240000);
