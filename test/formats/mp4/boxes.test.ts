// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { applyPatches, freeBox, loadBoxes, Mp4Error, MP4_LIMITS, readTopLevel, walk, type Box } from "../../../src/formats/mp4/boxes.ts";
import { box, buildMp4, cat, fourcc, fullBox, qtMeta, trak, u32, udtaText, utf8, xmpPacket, xmpUuid } from "../../helpers/mp4-builder.ts";

const blob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]);
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
const code = async (f: () => Promise<unknown>) => {
  try {
    await f();
  } catch (e) {
    return e instanceof Mp4Error ? e.code : String(e);
  }
  return "ok";
};
const types = (bs: Box[]) => bs.map((b) => b.type);

describe("readTopLevel", () => {
  it("最上位の箱の並びを読む（moov が前・後ろ・大きさ 1 の mdat・大きさ 0 の最後の箱）", async () => {
    expect(types(await readTopLevel(blob(buildMp4())))).toEqual(["ftyp", "moov", "mdat"]);
    expect(types(await readTopLevel(blob(buildMp4({ moovAfterMdat: true }))))).toEqual(["ftyp", "mdat", "moov"]);
    const large = await readTopLevel(blob(buildMp4({ largeMdat: true })));
    expect(large[2]).toMatchObject({ type: "mdat", headerSize: 16 });
    const zero = cat([buildMp4(), u32(0), fourcc("mdat"), utf8("rest-of-file")]);
    const top = await readTopLevel(blob(zero));
    expect(top.at(-1)).toMatchObject({ type: "mdat", size: 8 + 12 });
  });

  it("見出しより小さい大きさ・ファイルを超える大きさ → 読めない。箱の数が上限を超える → 大きすぎる", async () => {
    expect(await code(() => readTopLevel(blob(cat([u32(4), fourcc("free")]))))).toBe("unreadable");
    expect(await code(() => readTopLevel(blob(cat([u32(100), fourcc("free"), new Uint8Array(10)]))))).toBe("unreadable");
    expect(await code(() => readTopLevel(blob(cat(Array.from({ length: 6 }, () => box("free")))), { ...MP4_LIMITS, boxes: 5 }))).toBe("tooBig");
  });

  it("頭が箱の並びでない → 読めない", async () => {
    expect(await code(() => readTopLevel(blob(utf8("not an mp4 file at all"))))).toBe("unreadable");
  });
});

describe("loadBoxes", () => {
  it("moov の中を木にし、mdat は読まない。trak の udta・QuickTime の meta・stsd の項目・uuid が見える", async () => {
    const b = buildMp4({
      moovUdta: [udtaText("©xyz", "+35.0000+139.0000/")],
      meta: [["com.apple.quicktime.location.ISO6709", "+35.0000+139.0000/"]],
      traks: [trak(), trak({ handler: "meta", entry: "mebx", udta: [udtaText("©xyz", "+1+2/")] })],
      top: [xmpUuid(xmpPacket(""))],
    });
    const bl = blob(b);
    const { tree, bytesOf } = await loadBoxes(bl, await readTopLevel(bl));
    const paths = [...walk(tree)].map((w) => w.path.join("/"));
    expect(paths).toContain("moov/udta/©xyz");
    expect(paths).toContain("moov/trak/udta/©xyz");
    expect(paths).toContain("moov/trak/mdia/minf/stbl/stsd/mebx");
    expect(paths).toContain("moov/meta/keys");
    expect(paths).toContain("moov/meta/ilst/\0\0\0\u0001/data");
    expect(paths).toContain("uuid");
    const xyz = [...walk(tree)].find((w) => w.path.join("/") === "moov/udta/©xyz")!.box;
    expect(new TextDecoder().decode(bytesOf(xyz).subarray(12))).toBe("+35.0000+139.0000/");
    expect(tree.find((x) => x.type === "mdat")!.children).toBeUndefined();
  });

  it("ISO の meta（版とフラグ付き）も読む", async () => {
    const meta = fullBox("meta", 0, 0, box("hdlr", new Uint8Array(4), u32(0), fourcc("mdir"), new Uint8Array(13)), box("ilst"));
    const bl = blob(buildMp4({ moovUdta: [meta] }));
    const { tree } = await loadBoxes(bl, await readTopLevel(bl));
    expect([...walk(tree)].map((w) => w.path.join("/"))).toContain("moov/udta/meta/ilst");
  });

  it("親より大きい子 → 読めない。入れ子が深すぎる → 大きすぎる。読む箱の合計が上限を超える → 大きすぎる", async () => {
    const bad = cat([u32(16), fourcc("moov"), u32(100), fourcc("udta")]);
    const bl = blob(bad);
    expect(await code(async () => loadBoxes(bl, await readTopLevel(bl)))).toBe("unreadable");
    let deep = box("udta");
    for (let i = 0; i < 20; i++) deep = box("udta", deep);
    const d = blob(box("moov", deep));
    expect(await code(async () => loadBoxes(d, await readTopLevel(d)))).toBe("tooBig");
    const big = blob(buildMp4({ moovUdta: [box("free", new Uint8Array(2000))] }));
    expect(await code(async () => loadBoxes(big, await readTopLevel(big), { ...MP4_LIMITS, inMemory: 1000 }))).toBe("tooBig");
  });
});

describe("freeBox・applyPatches", () => {
  it("同じ大きさの free にして中身を 0 にする。大きさと、直した所の外のバイトは変わらない", async () => {
    const src = buildMp4({ moovUdta: [udtaText("©xyz", "+35.0000+139.0000/")] });
    const bl = blob(src);
    const { tree } = await loadBoxes(bl, await readTopLevel(bl));
    const xyz = [...walk(tree)].find((w) => w.box.type === "©xyz")!.box;
    const out = await bytes(applyPatches(bl, [freeBox(xyz)]));
    expect(out.length).toBe(src.length);
    const again = await loadBoxes(blob(out), await readTopLevel(blob(out)));
    const f = [...walk(again.tree)].find((w) => w.path.join("/") === "moov/udta/free")!.box;
    expect(f.size).toBe(xyz.size);
    expect(out.subarray(f.start + 8, f.start + f.size).every((x) => x === 0)).toBe(true);
    expect(out.subarray(0, xyz.start)).toEqual(src.subarray(0, xyz.start));
    expect(out.subarray(xyz.start + xyz.size)).toEqual(src.subarray(xyz.start + xyz.size));
  });

  it("重なる直し・ファイルの外の直し → 例外", () => {
    const bl = blob(new Uint8Array(20));
    expect(() => applyPatches(bl, [{ at: 0, bytes: new Uint8Array(5) }, { at: 4, bytes: new Uint8Array(2) }])).toThrow();
    expect(() => applyPatches(bl, [{ at: 18, bytes: new Uint8Array(5) }])).toThrow();
  });
});

it("QuickTime の meta の ilst を読む（keys の名前）", async () => {
  const bl = blob(buildMp4({ meta: [["com.apple.quicktime.make", "架空社"]] }));
  const { tree } = await loadBoxes(bl, await readTopLevel(bl));
  expect([...walk(tree)].some((w) => w.box.type === "keys")).toBe(true);
  expect(qtMeta([]).length).toBeGreaterThan(0);
});
