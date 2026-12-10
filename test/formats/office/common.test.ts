// SPDX-License-Identifier: AGPL-3.0-only
// Office の共通の型（O1〜O7）と、3 つの処理の入口（計画 第5段 Task 3）。中身はすべて架空。
import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import { HandlerError } from "../../../src/formats/handler.ts";
import { detectCommon, openOffice, tidyCommon, verifyCommon } from "../../../src/formats/office/common.ts";
import { docxHandler, pptxHandler, xlsxHandler } from "../../../src/formats/office/index.ts";
import { checkIntegrity, loadPackage } from "../../../src/formats/office/package.ts";
import { readZip, writeZip } from "../../../src/formats/office/zip.ts";
import { ja } from "../../../src/strings/ja.ts";
import { buildExifPayload, buildJpeg } from "../../helpers/jpeg-builder.ts";
import { buildDocx, buildPptx, buildXlsx, NOTE_VML, NS, override, rel } from "../../helpers/office-builder.ts";

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const T = "application/vnd.openxmlformats-officedocument.";
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const all = (b: Uint8Array) => [...readZip(b).values()].map(dec).join("\n");
const n = (f: { typeId: string }[], id: string) => f.filter((x) => x.typeId === id).length;
const failMessage = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e instanceof HandlerError ? e.userMessage ?? e.code : String(e); } return "ok"; };

const WC = `${XML}<w:comments xmlns:w="${NS.w}"><w:comment w:id="0" w:author="架空 査読者" w:initials="架査"><w:p><w:r><w:t>架空の指摘です</w:t></w:r></w:p></w:comment></w:comments>`;
const PEOPLE = `${XML}<w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:person w15:author="架空 査読者"><w15:presenceInfo w15:providerId="None" w15:userId="kasa@example.invalid"/></w15:person></w15:people>`;
const BODY_WITH_COMMENT = `<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>架空の本文</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="0"/></w:r></w:p>`;

/** コメント・書き手・テンプレート・リンク・カスタム XML・画像の入った docx */
function richDocx(extra: { body?: string } = {}) {
  const jpeg = buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] });
  return buildDocx({
    body: extra.body ?? BODY_WITH_COMMENT,
    settings: `<w:attachedTemplate r:id="rIdTpl"/>`,
    parts: {
      "word/comments.xml": WC,
      "word/people.xml": PEOPLE,
      "word/media/image1.jpeg": jpeg,
      "customXml/item1.xml": `${XML}<root><架空>庁内の管理番号</架空></root>`,
      "customXml/itemProps1.xml": `${XML}<ds:datastoreItem ds:itemID="{00000000-0000-0000-0000-000000000001}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>`,
    },
    types: [
      override("word/comments.xml", `${T}wordprocessingml.comments+xml`),
      override("word/people.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.people+xml"),
      override("customXml/itemProps1.xml", `${T}customXmlProperties+xml`),
    ],
    rels: {
      "word/document.xml": [
        rel("rIdC", "comments", "comments.xml"), rel("rIdP", "http://schemas.microsoft.com/office/2011/relationships/people", "people.xml"),
        rel("rIdImg", "image", "media/image1.jpeg"), rel("rIdX", "customXml", "../customXml/item1.xml"),
        rel("rIdLink", "hyperlink", "file:///\\\\kaku-server\\kyoyu\\架空.xlsx", true),
      ],
      "word/settings.xml": [rel("rIdTpl", "attachedTemplate", "file:///C:\\Users\\kaku\\AppData\\架空.dotm", true)],
      "customXml/item1.xml": [rel("rIdIP", "customXmlProps", "itemProps1.xml")],
    },
  });
}

test("accepts：頭が ZIP か OLE で、拡張子がその形式のもの", () => {
  const head = buildDocx().subarray(0, 2048);
  expect(docxHandler.accepts("a.docx", head)).toBe(true);
  expect(docxHandler.accepts("a.DOCM", head)).toBe(true);
  expect(xlsxHandler.accepts("a.docx", head)).toBe(false);
  expect(docxHandler.accepts("a.zip", head)).toBe(false);
  expect(docxHandler.accepts("a.docx", new TextEncoder().encode("架空の字"))).toBe(false);
  expect(pptxHandler.accepts("a.pptx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe(true);
});

test("パスワード付き（OLE）・Strict 形式・拡張子の取り違えは、黙って 0 件にせず理由を示す", async () => {
  const ole = new Uint8Array(512);
  ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const s = await inspectFile("架空.docx", ole);
  expect(s.error).toBe("unreadable");
  expect(s.errorMessage).toBe(ja.errors.office.encrypted);

  const strict = readZip(buildDocx());
  strict.set("_rels/.rels", new TextEncoder().encode(dec(strict.get("_rels/.rels")!).replace(/http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/officeDocument/, "http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument")));
  expect((await inspectFile("架空.docx", writeZip(strict))).errorMessage).toBe(ja.errors.office.strict);

  expect((await inspectFile("架空.docx", buildXlsx())).errorMessage).toBe(ja.errors.office.mismatch);
  expect((await inspectFile("架空.docx", zipSync({ "a.txt": new Uint8Array([1]) }))).error).toBe("unreadable");
});

test("docx：O1〜O6 を見つけ、整えると 0 件。値はどの部品にも残らず、関係の食い違いも無い", async () => {
  const bytes = richDocx();
  const f = (await docxHandler.inspect(bytes)).findings;
  expect(n(f, "O1")).toBe(7); // creator・lastModifiedBy・created・Company・Manager・Template・TotalTime
  expect(f.filter((x) => x.typeId === "O2").map((x) => x.action)).toEqual(["remove", "remove"]);
  expect(n(f, "O4")).toBe(1);
  expect(f.filter((x) => x.typeId === "O5").map((x) => x.action).sort()).toEqual(["remove", "review"]);
  expect(n(f, "O6")).toBe(1);
  expect(f.some((x) => x.preview && [...x.preview].length > 2)).toBe(true); // 見つけた字は伏せずに見せる（2026-12-10 から）

  const t = await docxHandler.tidy(bytes, new Set(["O1", "O2", "O4", "O5", "O6"]), { keepOrientation: true });
  const c = Object.fromEntries(t.counts.map((x) => [x.typeId, x]));
  for (const id of ["O1", "O2", "O4", "O6"]) expect(c[id]).toMatchObject({ after: 0, kept: false, action: "remove" });
  expect(c.O5).toMatchObject({ before: 1, after: 0, reviewAfter: 1 }); // リンクは確認だけなので残る
  const text = all(t.bytes);
  for (const v of ["架空 作者", "架空 更新者", "架空株式会社", "架空 部長", "架空 査読者", "kasa@example.invalid", "架空の指摘", "AppData", "庁内の管理番号", "commentReference", "commentRangeStart"]) expect(text).not.toContain(v);
  expect(text).toContain("架空の本文");
  expect(text).toContain("kaku-server"); // リンクは消さない
  const o = openOffice(t.bytes, "docx");
  expect(checkIntegrity(o.pkg)).toEqual([]);
  expect([...o.pkg.parts.keys()].some((k) => k.startsWith("customXml/"))).toBe(false);
  expect(dec(o.pkg.parts.get("word/document.xml")!)).not.toContain("CommentReference"); // 空になった run も外す
});

test("O4：文書の中の写真の位置情報を外し、画像の部分は変えない", async () => {
  const t = await docxHandler.tidy(richDocx(), new Set(["O4"]), { keepOrientation: true });
  const img = readZip(t.bytes).get("word/media/image1.jpeg")!;
  const again = (await docxHandler.inspect(t.bytes)).findings;
  expect(n(again, "O4")).toBe(0);
  expect(img.length).toBeLessThan(readZip(richDocx()).get("word/media/image1.jpeg")!.length);
});

test("印を外した型は残し、kept にする（O1 を残す）", async () => {
  const t = await docxHandler.tidy(richDocx(), new Set(["O2"]), { keepOrientation: true });
  const o1 = t.counts.find((x) => x.typeId === "O1")!;
  expect(o1).toMatchObject({ before: 7, after: 7, kept: true });
  expect(all(t.bytes)).toContain("架空 作者");
});

test("残り探し：外した値が本文の見える所にも同じ字である → 保存を止めない", async () => {
  const body = `<w:p><w:r><w:t>担当：架空 作者・架空 査読者・架空の指摘です</w:t></w:r></w:p>${BODY_WITH_COMMENT}`;
  const t = await docxHandler.tidy(richDocx({ body }), new Set(["O1", "O2"]), { keepOrientation: true });
  expect(all(t.bytes)).toContain("担当：架空 作者");
  expect(t.counts.find((x) => x.typeId === "O2")?.after).toBe(0);
});

test("残り探し：整え方が値を残したとき（わざと壊す）→ 残りを捕まえ、保存させない", () => {
  const bytes = richDocx();
  const o = openOffice(bytes, "docx");
  const before = { parts: new Map(o.pkg.parts), findings: detectCommon(o).findings, integrity: checkIntegrity(o.pkg) };
  const t = tidyCommon(o, new Set(["O1", "O2"]), { keepOrientation: true });
  // 整えたあとの部品に、外したはずのコメントの部品を戻す（整え方の誤りを作る）
  const parts = readZip(writeZip(o.pkg.parts));
  parts.set("word/stray.xml", new TextEncoder().encode(WC));
  const broken = loadPackage(parts);
  const v = verifyCommon(before, { pkg: broken, kind: "docx", main: "word/document.xml" }, new Set(["O1", "O2"]), t.removed);
  expect(v.leftValues).toBeGreaterThan(0);
});

test("O7：マクロ（.docm の vbaProject.bin）は警告だけ。整えても残す", async () => {
  const bytes = buildDocx({ parts: { "word/vbaProject.bin": new Uint8Array([1, 2, 3]) }, rels: { "word/document.xml": [rel("rIdV", "http://schemas.microsoft.com/office/2006/relationships/vbaProject", "vbaProject.bin")] } });
  const s = await inspectFile("架空.docm", bytes);
  expect(s.findings.filter((x) => x.typeId === "O7").map((x) => x.action)).toEqual(["warn"]);
  const t = await tidyFile(s, true);
  expect(t.result?.counts.find((x) => x.typeId === "O7")).toMatchObject({ before: 1, after: 1, action: "warn" });
  expect(readZip(t.result!.bytes!).has("word/vbaProject.bin")).toBe(true);
});

test("xlsx：埋め込み（O3）は確認だけ。threadedComments と persons を外す", async () => {
  const bytes = buildXlsx({
    parts: {
      "xl/embeddings/oleObject1.bin": new Uint8Array([9, 9, 9]),
      "xl/threadedComments/threadedComment1.xml": `${XML}<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><threadedComment ref="A1" id="{00000000-0000-0000-0000-00000000000A}" personId="{00000000-0000-0000-0000-00000000000B}"><text>架空のスレッド</text></threadedComment></ThreadedComments>`,
      "xl/persons/person.xml": `${XML}<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person displayName="架空 係長" id="{00000000-0000-0000-0000-00000000000B}" userId="kakari@example.invalid" providerId="None"/></personList>`,
    },
    types: [override("xl/threadedComments/threadedComment1.xml", "application/vnd.ms-excel.threadedcomments+xml"), override("xl/persons/person.xml", "application/vnd.ms-excel.person+xml")],
    rels: {
      "xl/worksheets/sheet1.xml": [rel("rIdTC", "http://schemas.microsoft.com/office/2017/10/relationships/threadedComment", "../threadedComments/threadedComment1.xml"), rel("rIdO", "oleObject", "../embeddings/oleObject1.bin")],
      "xl/workbook.xml": [rel("rIdPe", "http://schemas.microsoft.com/office/2017/10/relationships/person", "persons/person.xml")],
    },
  });
  const s = await inspectFile("架空.xlsx", bytes);
  expect(s.error).toBeUndefined();
  expect(s.findings.filter((x) => x.typeId === "O3").map((x) => x.action)).toEqual(["review"]);
  expect(n(s.findings, "O2")).toBe(2);
  const t = await tidyFile(s, true);
  expect(t.tidyError).toBeUndefined();
  expect(t.result?.ok).toBe(true);
  expect(t.result?.counts.find((x) => x.typeId === "O3")).toMatchObject({ before: 1, after: 1, action: "review" });
  const text = all(t.result!.bytes!);
  for (const v of ["架空のスレッド", "架空 係長", "kakari@example.invalid"]) expect(text).not.toContain(v);
});

test("xlsx：古いメモ（comments）を外すと、メモの図（VML）とシートの legacyDrawing も外す", async () => {
  const bytes = buildXlsx({
    sheet: `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>架空の値</t></is></c></row></sheetData><legacyDrawing r:id="rIdV"/>`,
    parts: {
      "xl/comments1.xml": `${XML}<comments xmlns="${NS.x}"><authors><author>架空 係長</author></authors><commentList><comment ref="A1" authorId="0"><text><t>架空のメモ</t></text></comment></commentList></comments>`,
      "xl/drawings/vmlDrawing1.vml": NOTE_VML,
    },
    types: [override("xl/comments1.xml", `${T}spreadsheetml.comments+xml`), `<Default Extension="vml" ContentType="${T}vmlDrawing"/>`],
    rels: { "xl/worksheets/sheet1.xml": [rel("rIdCm", "comments", "../comments1.xml"), rel("rIdV", "vmlDrawing", "../drawings/vmlDrawing1.vml")] },
  });
  const t = await xlsxHandler.tidy(bytes, new Set(["O2"]), { keepOrientation: true });
  expect(t.counts.find((x) => x.typeId === "O2")).toMatchObject({ before: 1, after: 0 });
  expect(t.notDone).toEqual([]);
  const text = all(t.bytes);
  for (const v of ["架空のメモ", "legacyDrawing", "vmlDrawing1", "ObjectType"]) expect(text).not.toContain(v);
  expect(checkIntegrity(openOffice(t.bytes, "xlsx").pkg)).toEqual([]);
});

test("pptx：古いコメントと作者の一覧を外す。インクの注釈は確認だけ", async () => {
  const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
  const bytes = buildPptx({
    parts: {
      "ppt/comments/comment1.xml": `${XML}<p:cmLst xmlns:p="${P}"><p:cm authorId="0" idx="1"><p:pos x="10" y="10"/><p:text>架空のスライドへの指摘</p:text></p:cm></p:cmLst>`,
      "ppt/commentAuthors.xml": `${XML}<p:cmAuthorLst xmlns:p="${P}"><p:cmAuthor id="0" name="架空 課長" initials="架課" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`,
      "ppt/ink/ink1.xml": `${XML}<inkml:ink xmlns:inkml="http://www.w3.org/2003/InkML"/>`,
    },
    types: [override("ppt/comments/comment1.xml", `${T}presentationml.comments+xml`), override("ppt/commentAuthors.xml", `${T}presentationml.commentAuthors+xml`), override("ppt/ink/ink1.xml", "application/inkml+xml")],
    rels: {
      "ppt/slides/slide1.xml": [rel("rIdCm", "comments", "../comments/comment1.xml"), rel("rIdInk", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml", "../ink/ink1.xml")],
      "ppt/presentation.xml": [rel("rIdCA", "commentAuthors", "commentAuthors.xml")],
    },
  });
  const f = (await pptxHandler.inspect(bytes)).findings;
  expect(f.filter((x) => x.typeId === "O2").map((x) => x.action).sort()).toEqual(["remove", "remove", "review"]);
  const t = await pptxHandler.tidy(bytes, new Set(["O1", "O2"]), { keepOrientation: true });
  expect(t.counts.find((x) => x.typeId === "O2")).toMatchObject({ before: 2, after: 0, reviewAfter: 1 });
  const text = all(t.bytes);
  for (const v of ["架空のスライドへの指摘", "架空 課長"]) expect(text).not.toContain(v);
});

test("texts：本文・コメント・書き手・プロパティの字を返す（C1・C2 にかける）", async () => {
  const r = await docxHandler.texts!(richDocx());
  const joined = r.items.map((i) => i.text).join("\n");
  for (const v of ["架空の本文", "架空の指摘です", "架空 査読者", "架空 作者", "架空株式会社"]) expect(joined).toContain(v);
  expect(r.pii).toBe(true);
});

test("app の流れ：docx を調べて整えると ok。禁止語は C2 として前→後を出す", async () => {
  const bytes = buildDocx({ parts: { "word/comments.xml": `${XML}<w:comments xmlns:w="${NS.w}"><w:comment w:id="0" w:author="架空"><w:p><w:r><w:t>部外秘の指摘</w:t></w:r></w:p></w:comment></w:comments>` }, types: [override("word/comments.xml", `${T}wordprocessingml.comments+xml`)], rels: { "word/document.xml": [rel("rIdC", "comments", "comments.xml")] } });
  const s = await inspectFile("架空.docx", bytes);
  expect(s.format).toBe("docx");
  expect(n(s.findings, "C2")).toBe(1);
  const t = await tidyFile(s, true);
  expect(t.result?.ok).toBe(true);
  expect(t.result?.counts.find((x) => x.typeId === "C2")).toMatchObject({ before: 1, after: 0 });
});

test("壊れた ZIP の中身は、tidy でも HandlerError（保存させない）", async () => {
  const b = buildDocx();
  expect(await failMessage(docxHandler.tidy(b.subarray(0, b.length - 30), new Set(["O1"]), { keepOrientation: true }))).toBe("unreadable");
});
