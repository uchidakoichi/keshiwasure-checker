// SPDX-License-Identifier: AGPL-3.0-only
// 全部の型を入れた Word・Excel・PowerPoint の見本（中身はすべて架空）。
// 画面と VM での確かめ（tools/fixtures/make-office.ts）と、LibreOffice のテストで使う。
import { buildExifPayload, buildJpeg } from "./jpeg-builder.ts";
import { buildDocx, buildPptx, buildXlsx, noteVml, NS, override, rel, textShape } from "./office-builder.ts";

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const T = "application/vnd.openxmlformats-officedocument.";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const A = `w:author="架空 校正者" w:date="2026-01-02T03:04:05Z"`;
const jpeg = () => buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] });
const ole = () => new TextEncoder().encode("架空の埋め込みファイル");
const customXml = {
  parts: {
    "customXml/item1.xml": `${XML}<root><架空>庁内の管理番号</架空></root>`,
    "customXml/itemProps1.xml": `${XML}<ds:datastoreItem ds:itemID="{00000000-0000-0000-0000-000000000001}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"/>`,
  },
  types: [override("customXml/itemProps1.xml", `${T}customXmlProperties+xml`)],
  rels: { "customXml/item1.xml": [rel("rIdIP", "customXmlProps", "itemProps1.xml")] },
};

/** Word の見本の本文：コメント・変更履歴・隠し文字・編集の識別子・画像・禁止語と個人情報らしい字 */
const DOCX_BODY = [
  `<w:p w:rsidR="00AB12CD" w:rsidRDefault="00AB12CD"><w:commentRangeStart w:id="0"/><w:r><w:t>架空の本文です。部外秘。連絡先 電話 090-3141-5926。</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>`,
  `<w:p><w:r><w:t>前</w:t></w:r><w:ins w:id="1" ${A}><w:r><w:t>挿入</w:t></w:r></w:ins><w:del w:id="2" ${A}><w:r><w:delText>架空の消した字</w:delText></w:r></w:del></w:p>`,
  `<w:p><w:r><w:t>見える字</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t>架空の隠した字</w:t></w:r></w:p>`,
  `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="100000" cy="100000"/><wp:docPr id="1" name="pic"/><a:graphic xmlns:a="${NS.a}"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="pic"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg" xmlns:r="${R}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100000" cy="100000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
].join("");

/** O1〜O6・W1〜W4・C1・C2 の入った docx（マクロの O7 は sampleDocm） */
export function sampleDocx(): Uint8Array {
  const hdr = `${XML}<w:hdr xmlns:w="${NS.w}"><w:p><w:r><w:t>架空 下書き</w:t></w:r></w:p></w:hdr>`;
  return buildDocx({
    body: DOCX_BODY,
    settings: `<w:attachedTemplate r:id="rIdTpl"/><w:rsids><w:rsidRoot w:val="00AB12CD"/><w:rsid w:val="00AB12CD"/></w:rsids><w:docVars><w:docVar w:name="KasouKanri" w:val="架空の管理値"/></w:docVars>`,
    parts: {
      "word/comments.xml": `${XML}<w:comments xmlns:w="${NS.w}"><w:comment w:id="0" w:author="架空 査読者" w:initials="架査"><w:p><w:r><w:t>架空の指摘です</w:t></w:r></w:p></w:comment></w:comments>`,
      "word/header1.xml": hdr,
      "word/media/image1.jpeg": jpeg(),
      "word/embeddings/oleObject1.bin": ole(),
      ...customXml.parts,
    },
    types: [override("word/comments.xml", `${T}wordprocessingml.comments+xml`), override("word/header1.xml", `${T}wordprocessingml.header+xml`), ...customXml.types],
    rels: {
      "word/document.xml": [
        rel("rIdC", "comments", "comments.xml"), rel("rIdH", "header", "header1.xml"), rel("rIdImg", "image", "media/image1.jpeg"),
        rel("rIdOle", "oleObject", "embeddings/oleObject1.bin"), rel("rIdX", "customXml", "../customXml/item1.xml"),
        rel("rIdLink", "hyperlink", "file:///\\\\kasou-server\\kyoyu\\架空.xlsx", true),
      ],
      "word/settings.xml": [rel("rIdTpl", "attachedTemplate", "file:///C:\\Users\\kasou\\AppData\\架空.dotm", true)],
      ...customXml.rels,
    },
  });
}

/** マクロ（O7）付きの docm */
export function sampleDocm(): Uint8Array {
  const b = buildDocx({
    body: `<w:p><w:r><w:t>架空のマクロ付き文書</w:t></w:r></w:p>`,
    parts: { "word/vbaProject.bin": new TextEncoder().encode("架空のマクロ") },
    types: [override("word/vbaProject.bin", "application/vnd.ms-office.vbaProject")],
    rels: { "word/document.xml": [rel("rIdVba", "http://schemas.microsoft.com/office/2006/relationships/vbaProject", "vbaProject.bin")] },
  });
  return b;
}

const STYLES = `${XML}<styleSheet xmlns="${NS.x}">`
  + `<numFmts count="1"><numFmt numFmtId="164" formatCode=";;;"/></numFmts>`
  + `<fonts count="2"><font><sz val="11"/></font><font><color rgb="FFFFFFFF"/><sz val="11"/></font></fonts>`
  + `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>`
  + `<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>`
  + `<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="164" fontId="0" fillId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" applyFont="1"/></cellXfs>`
  + `</styleSheet>`;
const cell = (r: string, text: string, s?: number) => `<c r="${r}" t="inlineStr"${s !== undefined ? ` s="${s}"` : ""}><is><t>${text}</t></is></c>`;

/** O1・O2（メモと VML）・O6・X1〜X6・C1・C2 の入った xlsx */
export function sampleXlsx(): Uint8Array {
  const sheet2 = `${XML}<worksheet xmlns="${NS.x}"><sheetData><row r="1">${cell("A1", "架空の裏のシート")}</row></sheetData></worksheet>`;
  return buildXlsx({
    sheets: `<sheet name="Sheet1" sheetId="1" r:id="rIdS1"/><sheet name="架空の裏" sheetId="2" state="hidden" r:id="rIdS2"/>`,
    sheet: `<cols><col min="3" max="3" width="9" hidden="1" customWidth="1"/></cols><sheetData>`
      + `<row r="1">${cell("A1", "架空の値。部外秘")}${cell("B1", "架空の見えない字1", 1)}${cell("C1", "架空の隠した列")}${cell("D1", "架空の白い字", 2)}</row>`
      + `<row r="2" hidden="1">${cell("A2", "架空の隠した行")}</row>`
      + `<row r="3"><c r="A3"><f>[1]Sheet1!A1</f><v>1</v></c></row>`
      + `</sheetData><legacyDrawing r:id="rIdV"/>`,
    workbookExtra: `<externalReferences><externalReference r:id="rIdE"/></externalReferences><definedNames><definedName name="架空の隠し名" hidden="1">Sheet1!$A$1</definedName></definedNames><pivotCaches><pivotCache cacheId="1" r:id="rIdPc"/></pivotCaches>`,
    parts: {
      "xl/worksheets/sheet2.xml": sheet2,
      "xl/styles.xml": STYLES,
      "xl/comments1.xml": `${XML}<comments xmlns="${NS.x}"><authors><author>架空 係長</author></authors><commentList><comment ref="A1" authorId="0"><text><t>架空のメモ</t></text></comment></commentList></comments>`,
      "xl/drawings/vmlDrawing1.vml": noteVml(),
      "xl/externalLinks/externalLink1.xml": `${XML}<externalLink xmlns="${NS.x}" xmlns:r="${R}"><externalBook r:id="rId1"><sheetNames><sheetName val="Sheet1"/></sheetNames><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1"><v>1</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>`,
      "xl/connections.xml": `${XML}<connections xmlns="${NS.x}"><connection id="1" name="架空の接続" type="1" refreshedVersion="6"><dbPr connection="DSN=kasou" command="SELECT 1"/></connection></connections>`,
      "xl/pivotCache/pivotCacheDefinition1.xml": `${XML}<pivotCacheDefinition xmlns="${NS.x}" xmlns:r="${R}" r:id="rId1" refreshedVersion="6" recordCount="2"><cacheSource type="worksheet"><worksheetSource ref="A1:A1" sheet="Sheet1"/></cacheSource><cacheFields count="1"><cacheField name="値" numFmtId="0"><sharedItems><s v="架空の値"/></sharedItems></cacheField></cacheFields></pivotCacheDefinition>`,
      "xl/pivotCache/pivotCacheRecords1.xml": `${XML}<pivotCacheRecords xmlns="${NS.x}" count="2"><r><x v="0"/></r><r><s v="架空の消した行"/></r></pivotCacheRecords>`,
      ...customXml.parts,
    },
    types: [
      override("xl/worksheets/sheet2.xml", `${T}spreadsheetml.worksheet+xml`), override("xl/styles.xml", `${T}spreadsheetml.styles+xml`),
      override("xl/comments1.xml", `${T}spreadsheetml.comments+xml`), `<Default Extension="vml" ContentType="${T}vmlDrawing"/>`,
      override("xl/externalLinks/externalLink1.xml", `${T}spreadsheetml.externalLink+xml`), override("xl/connections.xml", `${T}spreadsheetml.connections+xml`),
      override("xl/pivotCache/pivotCacheDefinition1.xml", `${T}spreadsheetml.pivotCacheDefinition+xml`), override("xl/pivotCache/pivotCacheRecords1.xml", `${T}spreadsheetml.pivotCacheRecords+xml`),
      ...customXml.types,
    ],
    rels: {
      "xl/workbook.xml": [
        rel("rIdS2", "worksheet", "worksheets/sheet2.xml"), rel("rIdSt", "styles", "styles.xml"), rel("rIdE", "externalLink", "externalLinks/externalLink1.xml"),
        rel("rIdC", "connections", "connections.xml"), rel("rIdPc", "pivotCacheDefinition", "pivotCache/pivotCacheDefinition1.xml"), rel("rIdX", "customXml", "../customXml/item1.xml"),
      ],
      "xl/worksheets/sheet1.xml": [rel("rIdCm", "comments", "../comments1.xml"), rel("rIdV", "vmlDrawing", "../drawings/vmlDrawing1.vml")],
      "xl/externalLinks/externalLink1.xml": [rel("rId1", "externalLinkPath", "file:///\\\\kasou-server\\share\\架空の元.xlsx", true)],
      "xl/pivotCache/pivotCacheDefinition1.xml": [rel("rId1", "pivotCacheRecords", "pivotCacheRecords1.xml")],
      ...customXml.rels,
    },
  });
}

const P_NS = `xmlns:a="${NS.a}" xmlns:r="${R}" xmlns:p="${NS.p}"`;

/** O1・O2・O4・P1〜P3・C1・C2 の入った pptx */
export function samplePptx(): Uint8Array {
  const notes = `${XML}<p:notes ${P_NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>架空の発表メモ</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`;
  const pic = `<p:pic><p:nvPicPr><p:cNvPr id="9" name="pic"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="5000000" y="3000000"/><a:ext cx="1000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  return buildPptx({
    slide: textShape(2, "架空のスライド。部外秘") + textShape(3, "架空のスライドの外", 9300000, 100000) + pic,
    slide2Attrs: `show="0"`,
    parts: {
      "ppt/notesSlides/notesSlide1.xml": notes,
      "ppt/media/image1.jpeg": jpeg(),
      "ppt/comments/comment1.xml": `${XML}<p:cmLst xmlns:p="${NS.p}"><p:cm authorId="0" idx="1"><p:pos x="10" y="10"/><p:text>架空のスライドへの指摘</p:text></p:cm></p:cmLst>`,
      "ppt/commentAuthors.xml": `${XML}<p:cmAuthorLst xmlns:p="${NS.p}"><p:cmAuthor id="0" name="架空 課長" initials="架課" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`,
    },
    types: [
      override("ppt/notesSlides/notesSlide1.xml", `${T}presentationml.notesSlide+xml`), override("ppt/comments/comment1.xml", `${T}presentationml.comments+xml`),
      override("ppt/commentAuthors.xml", `${T}presentationml.commentAuthors+xml`),
    ],
    rels: {
      "ppt/slides/slide1.xml": [rel("rIdN", "notesSlide", "../notesSlides/notesSlide1.xml"), rel("rIdImg", "image", "../media/image1.jpeg"), rel("rIdCm", "comments", "../comments/comment1.xml")],
      "ppt/notesSlides/notesSlide1.xml": [rel("rIdS", "slide", "../slides/slide1.xml")],
      "ppt/presentation.xml": [rel("rIdCA", "commentAuthors", "commentAuthors.xml")],
    },
  });
}
