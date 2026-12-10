// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import { readTopLevel } from "../../../src/formats/mp4/boxes.ts";
import { buildZip } from "../../helpers/zip-builder.ts";
import { box, buildMp4, cat, fourcc, fullBox, trak, u32, udtaText, utf8, xmpPacket, xmpUuid } from "../../helpers/mp4-builder.ts";

const LOC = "+35.6812+139.7671+012.345/";
const blob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]);
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const has = (hay: Uint8Array, s: string) => Buffer.from(hay).includes(Buffer.from(utf8(s)));
const ids = (fs: { typeId: string }[]) => fs.map((f) => f.typeId);
const count = (t: Awaited<ReturnType<typeof tidyFile>>, id: string) => t.result?.counts.find((c) => c.typeId === id);

/** 全部の型を入れた動画 */
function all(o: Parameters<typeof buildMp4>[0] = {}) {
  return buildMp4({
    created: 3_800_000_000,
    moovUdta: [udtaText("©xyz", LOC), udtaText("©mak", "架空カメラ社"), udtaText("©swr", "架空ソフト 1.0"), udtaText("©day", "2026-12-06")],
    meta: [["com.apple.quicktime.location.ISO6709", LOC], ["com.apple.quicktime.model", "架空機種"]],
    traks: [trak({ created: 3_800_000_000, udta: [udtaText("©xyz", "+1.0+2.0/")] }), trak({ handler: "meta", entry: "mebx" })],
    top: [xmpUuid(xmpPacket("<rdf:RDF/>"))],
    ...o,
  });
}

describe("見つける", () => {
  it("V1〜V5 が見つかり、V5 は確認だけ", async () => {
    const s = await inspectFile("動画.mp4", blob(all()));
    expect(s.error).toBeUndefined();
    expect(s.format).toBe("mp4");
    const got = ids(s.findings);
    expect(got.filter((x) => x === "V1")).toHaveLength(3); // moov の ©xyz・trak の ©xyz・meta の ISO6709
    for (const id of ["V2", "V3", "V4", "V5"]) expect(got).toContain(id);
    expect(s.findings.find((f) => f.typeId === "V5")).toMatchObject({ action: "review", severity: "high" });
    // 見つけた字は伏せずに見せる
    expect(s.findings.find((f) => f.typeId === "V1")!.preview).toMatch(/^\+1\.0\+2\.0/);
  });

  it("moov が mdat の後ろ・大きさ 1 の mdat・ftyp の無い MOV・ISO の meta（©too）でも見つかる", async () => {
    for (const o of [{ moovAfterMdat: true }, { largeMdat: true }, { noFtyp: true }]) {
      const s = await inspectFile("a.mov", blob(all(o)));
      expect(ids(s.findings)).toContain("V1");
    }
    const iso = fullBox("meta", 0, 0, box("hdlr", new Uint8Array(4), u32(0), fourcc("mdir"), new Uint8Array(13)),
      box("ilst", box("©too", box("data", u32(1), u32(0), utf8("Lavf61.7.100")))));
    const s = await inspectFile("a.mp4", blob(buildMp4({ moovUdta: [iso] })));
    expect(ids(s.findings)).toContain("V2");
  });

  it("3GPP の位置の箱（udta の loci。ffmpeg が MP4 に書く）は V1。meta の鍵の接頭辞の無い名前（creation_time・location など）も見つける", async () => {
    const loci = fullBox("loci", 0, 0, new Uint8Array([0x15, 0xc7]), utf8("架空\0"), new Uint8Array([0]), u32(0x008bc44a), u32(0x0023ae6e), u32(0), utf8("earth\0\0"));
    const s = await inspectFile("a.mp4", blob(buildMp4({ moovUdta: [loci], meta: [["creation_time", "2026-01-02T03:04:05Z"], ["location", LOC]] })));
    expect(ids(s.findings).sort()).toEqual(["V1", "V1", "V2"]);
    const t = await tidyFile(s, true);
    expect(count(t, "V1")).toMatchObject({ before: 2, after: 0 });
    expect(has(await bytes(t.result!.blob!), "2026-01-02")).toBe(false);
  });

  it("Apple の位置の鍵（location.name・location.note・direction.facing など）も V1 で、整えると値が残らない", async () => {
    const src = buildMp4({ meta: [["com.apple.quicktime.location.name", "Kakuu Station"], ["com.apple.quicktime.location.note", "near home 1-2-3"], ["com.apple.quicktime.direction.facing", "123.4"]] });
    const s = await inspectFile("a.mov", blob(src));
    expect(ids(s.findings)).toEqual(["V1", "V1", "V1"]);
    const t = await tidyFile(s, true);
    expect(count(t, "V1")).toMatchObject({ before: 3, after: 0 });
    const out = await bytes(t.result!.blob!);
    for (const v of ["Kakuu Station", "near home"]) expect(has(out, v)).toBe(false);
  });

  it("鍵の名前空間が udta（名前が ©xyz）の位置も V1", async () => {
    const s = await inspectFile("a.mov", blob(buildMp4({ meta: [["©xyz", LOC, "udta"]] })));
    expect(ids(s.findings)).toEqual(["V1"]);
  });

  it("hdlr が meta のトラックは、項目の種類（djmd など）を問わず V5", async () => {
    const s = await inspectFile("a.mp4", blob(buildMp4({ traks: [trak(), trak({ handler: "meta", entry: "djmd" })] })));
    expect(s.findings.find((f) => f.typeId === "V5")?.where).toContain("djmd");
  });

  it("ISO の meta の xml の箱に入った XMP も V3", async () => {
    const xml = fullBox("meta", 0, 0, box("hdlr", new Uint8Array(4), u32(0), fourcc("null"), new Uint8Array(13)), fullBox("xml ", 0, 0, utf8(xmpPacket("<exif:GPSLatitude>35,40.87N</exif:GPSLatitude>"))));
    const s = await inspectFile("a.mp4", blob(buildMp4({ top: [xml] })));
    expect(ids(s.findings)).toEqual(["V3"]);
    const t = await tidyFile(s, true);
    expect(count(t, "V3")).toMatchObject({ after: 0 });
  });

  it("知らない所にある位置らしい字（ISO 6709 の形）は「調べられなかった」に出し、整えても保存させない", async () => {
    const s = await inspectFile("a.mp4", blob(buildMp4({ moovUdta: [box("abcd", utf8(LOC)), udtaText("©mak", "架空カメラ社")] })));
    expect(s.notChecked.some((n) => n.typeId === "V1")).toBe(true);
    const t = await tidyFile(s, true);
    expect(t.tidyError).toBe("unreadable");
  });

  it("作者・アーティストの欄（meta の author・artist、udta の ©aut・©ART・auth）は V2 で、整えると名前が残らない", async () => {
    const auth = fullBox("auth", 0, 0, new Uint8Array([0x15, 0xc7]), utf8("Kakuu Hanako\0"));
    const src = buildMp4({
      meta: [["com.apple.quicktime.author", "Yamada Taro"], ["com.apple.quicktime.artist", "Suzuki Jiro"]],
      moovUdta: [udtaText("©aut", "Sato Ichiro"), udtaText("©ART", "Tanaka Saburo"), auth],
    });
    const s = await inspectFile("a.mov", blob(src));
    expect(ids(s.findings).filter((x) => x === "V2")).toHaveLength(5);
    const t = await tidyFile(s, true);
    expect(count(t, "V2")).toMatchObject({ before: 5, after: 0 });
    const out = await bytes(t.result!.blob!);
    for (const v of ["Yamada", "Suzuki", "Sato", "Tanaka", "Kakuu Hanako"]) expect(has(out, v)).toBe(false);
  });

  it("camm・gpmd のトラックも V5", async () => {
    for (const entry of ["camm", "gpmd"]) {
      const s = await inspectFile("a.mp4", blob(buildMp4({ traks: [trak(), trak({ handler: "meta", entry })] })));
      expect(ids(s.findings)).toContain("V5");
    }
  });

  it("何も無い動画は 0 件（日時が 0 なら V4 も無い）", async () => {
    const s = await inspectFile("a.mp4", blob(buildMp4()));
    expect(s.findings).toEqual([]);
  });

  it("字の項目（タイトルなど）に共通の検査をかける", async () => {
    const s = await inspectFile("a.mp4", blob(buildMp4({ moovUdta: [udtaText("©nam", "部外秘の記録")] })));
    expect(ids(s.findings)).toContain("C2");
  });

  it("細工した箱 → 読めない（止まらない）", async () => {
    const bad = cat([u32(16), fourcc("ftyp"), u32(0), u32(0), u32(0x7fffffff), fourcc("moov")]);
    const s = await inspectFile("a.mp4", blob(bad));
    expect(s.error).toBe("unreadable");
  });
});

describe("整える", () => {
  it("V1〜V4 が 0 件になり V5 は残る。大きさ・mdat の位置と中身は変わらず、値はどこにも残らない", async () => {
    const src = all();
    const s = await inspectFile("動画.mp4", blob(src));
    const t = await tidyFile(s, true);
    expect(t.tidyError).toBeUndefined();
    for (const id of ["V1", "V2", "V3", "V4"]) expect(count(t, id)).toMatchObject({ after: 0, kept: false });
    expect(count(t, "V5")!.after).toBe(1);
    expect(t.result!.ok).toBe(true);
    const out = await bytes(t.result!.blob!);
    expect(out.length).toBe(src.length);
    const a = (await readTopLevel(blob(src))).find((b) => b.type === "mdat")!;
    const b = (await readTopLevel(blob(out))).find((x) => x.type === "mdat")!;
    expect([b.start, b.size]).toEqual([a.start, a.size]);
    expect(out.subarray(a.start, a.start + a.size)).toEqual(src.subarray(a.start, a.start + a.size));
    for (const v of [LOC, "架空カメラ社", "架空機種", "2026-12-06", "xmpmeta"]) expect(has(out, v)).toBe(false);
  });

  it("位置の字が XMP の中にもあり、XMP の印を外して残す → 残り探しで保存させない", async () => {
    const src = all({ top: [xmpUuid(xmpPacket(`<exif:GPS>${LOC}</exif:GPS>`))] });
    const s = await inspectFile("a.mp4", blob(src));
    s.removeTypes.delete("V3");
    const t = await tidyFile(s, true);
    expect(t.tidyError).toBe("unreadable");
    expect(t.result).toBeUndefined();
  });

  it("外した値が最上位の free・skip の箱に残っている → 保存させない", async () => {
    for (const pad of ["free", "skip"]) {
      const s = await inspectFile("a.mp4", blob(buildMp4({ moovUdta: [udtaText("©xyz", LOC)], top: [box(pad, utf8(`old:${LOC}`))] })));
      const t = await tidyFile(s, true);
      expect(t.tidyError).toBe("unreadable");
    }
  });

  it("3GPP の字の箱（auth・titl など）も共通の検査にかける", async () => {
    const auth = fullBox("auth", 0, 0, new Uint8Array([0x15, 0xc7]), utf8("部外秘の作者\0"));
    const s = await inspectFile("a.mp4", blob(buildMp4({ moovUdta: [auth] })));
    expect(ids(s.findings)).toContain("C2");
  });

  it("V4 の印を外せば日時は残す。版 1（8 バイト）の日時も 0 にできる", async () => {
    const s = await inspectFile("a.mp4", blob(buildMp4({ created: 3_800_000_000, version: 1 })));
    expect(ids(s.findings)).toContain("V4");
    const t = await tidyFile(s, true);
    expect(count(t, "V4")).toMatchObject({ after: 0 });
    const s2 = await inspectFile("a.mp4", blob(buildMp4({ created: 3_800_000_000 })));
    s2.removeTypes.delete("V4");
    const t2 = await tidyFile(s2, true);
    expect(count(t2, "V4")).toMatchObject({ kept: true });
    expect(count(t2, "V4")!.after).toBeGreaterThan(0);
  });

  it("断片化した MP4（moof）：mdat が複数でも位置と中身は変わらず、moof の中は日時の対象にしない", async () => {
    const moof = box("moof", fullBox("mfhd", 0, 0, u32(1)), box("traf", fullBox("tfhd", 0, 0, u32(1))));
    const src = buildMp4({ moovUdta: [udtaText("©xyz", LOC)], top: [moof, box("mdat", utf8("FRAGMENT-DATA"))] });
    const s = await inspectFile("a.mp4", blob(src));
    expect(ids(s.findings)).toEqual(["V1"]);
    const t = await tidyFile(s, true);
    expect(count(t, "V1")).toMatchObject({ after: 0 });
    const out = await bytes(t.result!.blob!);
    expect(has(out, "FRAGMENT-DATA")).toBe(true);
    expect(out.length).toBe(src.length);
  });

  it("ZIP の中の動画も調べて整えられる（バイトの入口）", async () => {
    const z = buildZip([{ name: "video.mp4", data: all() }]);
    const s = await inspectFile("a.zip", z);
    expect(ids(s.findings)).toContain("V1");
    const t = await tidyFile(s, true);
    expect(count(t, "V1")).toMatchObject({ after: 0 });
  });
});
