// SPDX-License-Identifier: AGPL-3.0-only
// テスト用の最小の docx・xlsx・pptx を XML から組み立てる（中身は架空）。型ごとに部品や断片を足せる。
import { zipSync } from "fflate";

const enc = (s: string) => new TextEncoder().encode(s);
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PR = "http://schemas.openxmlformats.org/package/2006/relationships";
export const NS = {
  w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  x: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: R,
};

export type Extra = {
  /** 足す部品（名前→中身） */
  parts?: Record<string, string | Uint8Array>;
  /** [Content_Types].xml に足す Override・Default の断片 */
  types?: string[];
  /** 部品の名前→その部品の関係に足す Relationship の断片（"" はパッケージ） */
  rels?: Record<string, string[]>;
  /** docProps/core.xml・app.xml の中身（無ければ架空の作成者などの入ったもの） */
  core?: string;
  app?: string;
};

export const rel = (id: string, type: string, target: string, external = false) =>
  `<Relationship Id="${id}" Type="${type.includes("/") ? type : `${R}/${type}`}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`;
export const override = (part: string, type: string) => `<Override PartName="/${part}" ContentType="${type}"/>`;

const CORE = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>架空 作者</dc:creator><cp:lastModifiedBy>架空 更新者</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">2026-01-02T03:04:05Z</dcterms:created></cp:coreProperties>`;
const APP = `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>架空株式会社</Company><Manager>架空 部長</Manager><Template>Normal.dotm</Template><TotalTime>42</TotalTime></Properties>`;

function build(main: { part: string; type: string; relType: string }, base: Record<string, string>, baseTypes: string[], baseRels: Record<string, string[]>, x: Extra): Uint8Array {
  const parts: Record<string, string | Uint8Array> = { ...base, "docProps/core.xml": x.core ?? CORE, "docProps/app.xml": x.app ?? APP, ...(x.parts ?? {}) };
  const types = [
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`,
    `<Default Extension="xml" ContentType="application/xml"/>`,
    `<Default Extension="jpeg" ContentType="image/jpeg"/>`, `<Default Extension="png" ContentType="image/png"/>`, `<Default Extension="bin" ContentType="application/vnd.openxmlformats-officedocument.oleObject"/>`,
    override(main.part, main.type),
    override("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml"),
    override("docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml"),
    ...baseTypes, ...(x.types ?? []),
  ];
  const rels: Record<string, string[]> = {
    "": [rel("rIdMain", main.relType, main.part), rel("rIdCore", `${PR}/metadata/core-properties`, "docProps/core.xml"), rel("rIdApp", "extended-properties", "docProps/app.xml")],
  };
  for (const src of [baseRels, x.rels ?? {}]) for (const [k, v] of Object.entries(src)) rels[k] = [...(rels[k] ?? []), ...v];
  const files: Record<string, Uint8Array> = { "[Content_Types].xml": enc(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types.join("")}</Types>`) };
  for (const [src, list] of Object.entries(rels)) {
    const path = src === "" ? "_rels/.rels" : `${src.slice(0, src.lastIndexOf("/") + 1)}_rels/${src.slice(src.lastIndexOf("/") + 1)}.rels`;
    files[path] = enc(`${XML}<Relationships xmlns="${PR}">${list.join("")}</Relationships>`);
  }
  for (const [k, v] of Object.entries(parts)) files[k] = typeof v === "string" ? enc(v) : v;
  return zipSync(files, { level: 6 });
}

/** body：w:body の中身（sectPr の前）。settings：w:settings の中身 */
export function buildDocx(o: Extra & { body?: string; settings?: string } = {}): Uint8Array {
  const doc = `${XML}<w:document xmlns:w="${NS.w}" xmlns:r="${R}"><w:body>${o.body ?? `<w:p><w:r><w:t>架空の本文</w:t></w:r></w:p>`}<w:sectPr/></w:body></w:document>`;
  const settings = `${XML}<w:settings xmlns:w="${NS.w}" xmlns:r="${R}">${o.settings ?? ""}</w:settings>`;
  return build(
    { part: "word/document.xml", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml", relType: "officeDocument" },
    { "word/document.xml": doc, "word/settings.xml": settings },
    [override("word/settings.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml")],
    { "word/document.xml": [rel("rIdSettings", "settings", "settings.xml")] }, o);
}

/** sheet：worksheet の中身（sheetData を含む）。sheets：workbook の sheets の中身（無ければ Sheet1 だけ） */
export function buildXlsx(o: Extra & { sheet?: string; sheets?: string; workbookExtra?: string } = {}): Uint8Array {
  const wb = `${XML}<workbook xmlns="${NS.x}" xmlns:r="${R}"><sheets>${o.sheets ?? `<sheet name="Sheet1" sheetId="1" r:id="rIdS1"/>`}</sheets>${o.workbookExtra ?? ""}</workbook>`;
  const ws = `${XML}<worksheet xmlns="${NS.x}" xmlns:r="${R}">${o.sheet ?? `<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>架空の値</t></is></c></row></sheetData>`}</worksheet>`;
  return build(
    { part: "xl/workbook.xml", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", relType: "officeDocument" },
    { "xl/workbook.xml": wb, "xl/worksheets/sheet1.xml": ws },
    [override("xl/worksheets/sheet1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")],
    { "xl/workbook.xml": [rel("rIdS1", "worksheet", "worksheets/sheet1.xml")] }, o);
}

const THEME = `${XML}<a:theme xmlns:a="${NS.a}" name="t"><a:themeElements><a:clrScheme name="c"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="000000"/></a:dk2><a:lt2><a:srgbClr val="FFFFFF"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="f"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="m"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
const SPTREE = `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`;
const CLRMAP = `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>`;
const P_NS = `xmlns:a="${NS.a}" xmlns:r="${R}" xmlns:p="${NS.p}"`;
export const textShape = (id: number, text: string, x = 100000, y = 100000) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="t${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="2000000" cy="400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ja-JP"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;

/** slide：スライド 1 の spTree の中の図形。slideAttrs：p:sld に足す属性。slide2Attrs：あれば 2 枚目のスライドを足し、その p:sld に足す属性 */
export function buildPptx(o: Extra & { slide?: string; slideAttrs?: string; slide2Attrs?: string } = {}): Uint8Array {
  const pres = `${XML}<p:presentation ${P_NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rIdSl1"/>${o.slide2Attrs !== undefined ? `<p:sldId id="257" r:id="rIdSl2"/>` : ""}</p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const master = `${XML}<p:sldMaster ${P_NS}><p:cSld>${SPTREE}</p:spTree></p:cSld>${CLRMAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdL"/></p:sldLayoutIdLst></p:sldMaster>`;
  const layout = `${XML}<p:sldLayout ${P_NS}><p:cSld>${SPTREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const slide = `${XML}<p:sld ${P_NS}${o.slideAttrs ? ` ${o.slideAttrs}` : ""}><p:cSld>${SPTREE}${o.slide ?? textShape(2, "架空のスライド")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  const T = "application/vnd.openxmlformats-officedocument.";
  if (o.slide2Attrs !== undefined) {
    const s2 = `${XML}<p:sld ${P_NS}${o.slide2Attrs ? ` ${o.slide2Attrs}` : ""}><p:cSld>${SPTREE}${textShape(2, "架空の 2 枚目")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    o = {
      ...o,
      parts: { ...o.parts, "ppt/slides/slide2.xml": s2 },
      types: [...(o.types ?? []), override("ppt/slides/slide2.xml", `${T}presentationml.slide+xml`)],
      rels: { ...o.rels, "ppt/presentation.xml": [...(o.rels?.["ppt/presentation.xml"] ?? []), rel("rIdSl2", "slide", "slides/slide2.xml")], "ppt/slides/slide2.xml": [rel("rIdL", "slideLayout", "../slideLayouts/slideLayout1.xml")] },
    };
  }
  return build(
    { part: "ppt/presentation.xml", type: `${T}presentationml.presentation.main+xml`, relType: "officeDocument" },
    { "ppt/presentation.xml": pres, "ppt/slideMasters/slideMaster1.xml": master, "ppt/slideLayouts/slideLayout1.xml": layout, "ppt/slides/slide1.xml": slide, "ppt/theme/theme1.xml": THEME },
    [override("ppt/slideMasters/slideMaster1.xml", `${T}presentationml.slideMaster+xml`), override("ppt/slideLayouts/slideLayout1.xml", `${T}presentationml.slideLayout+xml`),
      override("ppt/slides/slide1.xml", `${T}presentationml.slide+xml`), override("ppt/theme/theme1.xml", `${T}theme+xml`)],
    {
      "ppt/presentation.xml": [rel("rIdM", "slideMaster", "slideMasters/slideMaster1.xml"), rel("rIdSl1", "slide", "slides/slide1.xml"), rel("rIdT", "theme", "theme/theme1.xml")],
      "ppt/slideMasters/slideMaster1.xml": [rel("rIdL", "slideLayout", "../slideLayouts/slideLayout1.xml"), rel("rIdT", "theme", "../theme/theme1.xml")],
      "ppt/slideLayouts/slideLayout1.xml": [rel("rIdM", "slideMaster", "../slideMasters/slideMaster1.xml")],
      "ppt/slides/slide1.xml": [rel("rIdL", "slideLayout", "../slideLayouts/slideLayout1.xml")],
    }, o);
}

/** Excel のメモの図（VML）。kinds：図形ごとの ObjectType（既定はメモ 1 つ） */
export const noteVml = (kinds: string[] = ["Note"]) =>
  `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">`
  + `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout>`
  + `<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>`
  + kinds.map((k, i) => `<v:shape id="_x0000_s${1025 + i}" type="#_x0000_t202" style="position:absolute;visibility:hidden"><v:textbox/><x:ClientData ObjectType="${k}"><x:Row>${i}</x:Row><x:Column>0</x:Column></x:ClientData></v:shape>`).join("")
  + `</xml>`;
export const NOTE_VML = noteVml();
