// SPDX-License-Identifier: AGPL-3.0-only
// Word の型（W1〜W4）（計画 第5段 Task 4）。中身はすべて架空。
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import { openOffice } from "../../../src/formats/office/common.ts";
import { docxHandler } from "../../../src/formats/office/index.ts";
import { checkIntegrity } from "../../../src/formats/office/package.ts";
import { elements, parsePart, textOf } from "../../../src/formats/office/xml.ts";
import { readZip } from "../../../src/formats/office/zip.ts";
import { buildDocx, NS, override, rel } from "../../helpers/office-builder.ts";

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const T = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const all = (b: Uint8Array) => [...readZip(b).values()].map(dec).join("\n");
const n = (f: { typeId: string }[], id: string) => f.filter((x) => x.typeId === id).length;
const A = `w:author="架空 校正者" w:date="2026-01-02T03:04:05Z"`;
const tidy = (b: Uint8Array, types: string[]) => docxHandler.tidy(b, new Set(types), { keepOrientation: true });
/** 本文の段落ごとの字 */
const paragraphs = (b: Uint8Array) => {
  const d = parsePart(readZip(b).get("word/document.xml")!);
  return [...elements(d, (e) => e.name === "w:p")].map((p) => textOf(p));
};

/** 削除の中の挿入、移動、削除された表の行、段落の記号の削除、書式の変更 */
const TRACKED = [
  `<w:p><w:r><w:t>前</w:t></w:r><w:ins w:id="1" ${A}><w:r><w:t>挿入</w:t></w:r><w:del w:id="2" w:author="架空 二人目" w:date="2026-01-03T00:00:00Z"><w:r><w:delText>挿入後に削除</w:delText></w:r></w:del></w:ins>`,
  `<w:del w:id="3" ${A}><w:r><w:delText>消した字</w:delText></w:r></w:del><w:r><w:rPr><w:b/><w:rPrChange w:id="4" ${A}><w:rPr/></w:rPrChange></w:rPr><w:t>太字</w:t></w:r></w:p>`,
  `<w:p><w:moveFromRangeStart w:id="5" w:name="move1" ${A}/><w:moveFrom w:id="6" ${A}><w:r><w:t>動かした字</w:t></w:r></w:moveFrom><w:moveFromRangeEnd w:id="5"/></w:p>`,
  `<w:p><w:moveToRangeStart w:id="7" w:name="move1" ${A}/><w:moveTo w:id="8" ${A}><w:r><w:t>動かした字</w:t></w:r></w:moveTo><w:moveToRangeEnd w:id="7"/></w:p>`,
  `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>`,
  `<w:tr><w:tc><w:p><w:r><w:t>残る行</w:t></w:r></w:p></w:tc></w:tr>`,
  `<w:tr><w:trPr><w:del w:id="9" ${A}/></w:trPr><w:tc><w:p><w:del w:id="10" ${A}><w:r><w:delText>消える行</w:delText></w:r></w:del></w:p></w:tc></w:tr></w:tbl>`,
  `<w:p><w:pPr><w:rPr><w:del w:id="11" ${A}/></w:rPr></w:pPr><w:r><w:t>段落A</w:t></w:r></w:p>`,
  `<w:p><w:pPr><w:rPr><w:ins w:id="12" ${A}/></w:rPr></w:pPr><w:r><w:t>段落B</w:t></w:r></w:p>`,
].join("");

test("W1：変更をひとつずつ見つける", async () => {
  const f = (await docxHandler.inspect(buildDocx({ body: TRACKED }))).findings.filter((x) => x.typeId === "W1");
  // ins・del（挿入の中）・del・rPrChange・moveFrom・moveTo・行の del・行の中の del・段落の記号の del・ins
  expect(f.length).toBe(10);
  expect(f.every((x) => x.action === "remove")).toBe(true);
});

test("W1：整える＝すべて承認。結果の字が「すべて承認した」ときの字と同じ", async () => {
  const t = await tidy(buildDocx({ body: TRACKED }), ["W1"]);
  expect(paragraphs(t.bytes)).toEqual(["前挿入太字", "", "動かした字", "残る行", "段落A", "段落B"]);
  const doc = dec(readZip(t.bytes).get("word/document.xml")!);
  for (const v of ["架空 校正者", "架空 二人目", "消した字", "挿入後に削除", "消える行", "w:ins", "w:del", "w:move", "PrChange"]) expect(doc).not.toContain(v);
  expect(doc).toContain("<w:b/>"); // 今の書式は残る
  expect(t.counts.find((x) => x.typeId === "W1")).toMatchObject({ before: 10, after: 0, kept: false });
  expect(t.notDone).toEqual(["段落の記号の削除は、印だけ外しました（段落はつないでいません）。"]);
  expect(checkIntegrity(openOffice(t.bytes, "docx").pkg)).toEqual([]);
});

test("W1：消した字が本文の見える所にも同じ字である → 保存を止めない", async () => {
  const body = `<w:p><w:r><w:t>消した字はここにもある</w:t></w:r></w:p><w:p><w:del w:id="1" ${A}><w:r><w:delText>消した字</w:delText></w:r></w:del></w:p>`;
  const t = await tidy(buildDocx({ body }), ["W1"]);
  expect(paragraphs(t.bytes)).toEqual(["消した字はここにもある", ""]);
});

test("W1 の印を外すと、変更履歴は残し kept にする（書き手の名前が残っても止めない）", async () => {
  const t = await tidy(buildDocx({ body: TRACKED }), ["O1"]);
  expect(t.counts.find((x) => x.typeId === "W1")).toMatchObject({ before: 10, after: 10, kept: true });
  expect(all(t.bytes)).toContain("架空 校正者");
});

const STYLES = `${XML}<w:styles xmlns:w="${NS.w}"><w:style w:type="character" w:styleId="Kakushi"><w:name w:val="架空の隠し"/><w:rsid w:val="00AB12CD"/><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`;
const withStyles = (body: string, settings = "") => buildDocx({
  body, settings,
  parts: { "word/styles.xml": STYLES },
  types: [override("word/styles.xml", `${T}styles+xml`)],
  rels: { "word/document.xml": [rel("rIdSt", "styles", "styles.xml")] },
});

test("W2：直接の隠し文字は外し、スタイルで隠した字は確認だけ。w:val が false の vanish は隠していない", async () => {
  const body = `<w:p><w:r><w:t>見える字</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t>架空の隠した字</w:t></w:r><w:r><w:rPr><w:vanish w:val="false"/></w:rPr><w:t>見せた字</w:t></w:r></w:p>`
    + `<w:p><w:r><w:rPr><w:rStyle w:val="Kakushi"/></w:rPr><w:t>スタイルの隠し</w:t></w:r></w:p>`;
  const b = withStyles(body);
  const f = (await docxHandler.inspect(b)).findings.filter((x) => x.typeId === "W2");
  expect(f.map((x) => x.action).sort()).toEqual(["remove", "review"]);
  const t = await tidy(b, ["W2"]);
  expect(paragraphs(t.bytes)).toEqual(["見える字見せた字", "スタイルの隠し"]);
  expect(all(t.bytes)).not.toContain("架空の隠した字");
  expect(t.counts.find((x) => x.typeId === "W2")).toMatchObject({ before: 1, after: 0, reviewAfter: 1 });
});

test("W3：編集の識別子（属性・一覧・スタイルの中）と文書変数を外す", async () => {
  const body = `<w:p w:rsidR="00AB12CD" w:rsidRDefault="00AB12CD" w:rsidP="00EF3456"><w:r w:rsidRPr="00EF3456"><w:t>架空の本文</w:t></w:r></w:p>`;
  const settings = `<w:rsids><w:rsidRoot w:val="00AB12CD"/><w:rsid w:val="00AB12CD"/></w:rsids><w:docVars><w:docVar w:name="KasouKanri" w:val="架空の管理値"/></w:docVars>`;
  const b = withStyles(body, settings);
  const f = (await docxHandler.inspect(b)).findings.filter((x) => x.typeId === "W3");
  expect(f.length).toBe(4); // 本文の属性・スタイルの w:rsid・設定の w:rsids・文書変数
  const t = await tidy(b, ["W3"]);
  const text = all(t.bytes);
  for (const v of ["rsid", "docVar", "架空の管理値", "KasouKanri"]) expect(text).not.toContain(v);
  expect(paragraphs(t.bytes)).toEqual(["架空の本文"]);
  expect(t.counts.find((x) => x.typeId === "W3")).toMatchObject({ before: 4, after: 0 });
});

test("W4：字のあるヘッダー・フッターは確認だけ。整えても残す", async () => {
  const hdr = (root: string, text: string) => `${XML}<w:${root} xmlns:w="${NS.w}"><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:${root}>`;
  const b = buildDocx({
    parts: { "word/header1.xml": hdr("hdr", "架空 下書き"), "word/footer1.xml": hdr("ftr", ""), },
    types: [override("word/header1.xml", `${T}header+xml`), override("word/footer1.xml", `${T}footer+xml`)],
    rels: { "word/document.xml": [rel("rIdH", "header", "header1.xml"), rel("rIdF", "footer", "footer1.xml")] },
  });
  const s = await inspectFile("架空.docx", b);
  expect(s.findings.filter((x) => x.typeId === "W4").map((x) => [x.action, x.where])).toEqual([["review", "ヘッダー（header1.xml）"]]);
  const t = await tidyFile(s, true);
  expect(t.result?.counts.find((x) => x.typeId === "W4")).toMatchObject({ before: 1, after: 1, action: "review" });
  expect(all(t.result!.bytes!)).toContain("架空 下書き");
});

test("app の流れ：変更履歴と隠し文字のある docx を整えると ok", async () => {
  const s = await inspectFile("架空.docx", withStyles(TRACKED + `<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>架空の隠した字</w:t></w:r></w:p>`));
  // スタイルの w:rsid があるので W3 も入る
  expect([...s.removeTypes].sort()).toEqual(["O1", "W1", "W2", "W3"]);
  const t = await tidyFile(s, true);
  expect(t.tidyError).toBeUndefined();
  expect(t.result?.ok).toBe(true);
  expect(n(t.result!.counts.filter((c) => c.after > 0 && c.action === "remove"), "W1")).toBe(0);
});
