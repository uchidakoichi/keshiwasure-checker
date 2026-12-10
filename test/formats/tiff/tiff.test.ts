// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { HandlerError } from "../../../src/formats/handler.ts";
import { detectTiff } from "../../../src/formats/tiff/detect.ts";
import { tiffHandler } from "../../../src/formats/tiff/index.ts";
import { sanitizeTiff } from "../../../src/formats/tiff/sanitize.ts";
import { verifyTiff } from "../../../src/formats/tiff/scan.ts";
import { buildTiff, GPS_IFD, type Ifd } from "../../helpers/tiff-builder.ts";

const STRIP1 = new Uint8Array(64).fill(0x11);
const STRIP2 = new Uint8Array(32).fill(0x22);
const page = (strip: Uint8Array, extra: Ifd["entries"] = [], next?: Ifd): Ifd => ({
  entries: [{ tag: 256, value: 8 }, { tag: 257, value: 8 }, { tag: 258, value: 8 }, { tag: 259, value: 1 }, { tag: 262, value: 1 },
    { tag: 273, value: { blob: strip } }, { tag: 277, value: 1 }, { tag: 278, value: 8 }, { tag: 279, value: strip.length, type: 4 }, ...extra],
  next,
});
const THUMB: Ifd = page(new Uint8Array(4).fill(0x33), [{ tag: 254, value: 1, type: 4 }]);
const ALL = (endian: "II" | "MM") => buildTiff(endian, page(STRIP1, [
  { tag: 269, value: "C:/架空/フォルダ/文書.tif" }, { tag: 270, value: "架空の説明" }, { tag: 271, value: "架空社" }, { tag: 305, value: "架空ソフト" },
  { tag: 315, value: "架空 太郎" }, { tag: 700, value: new TextEncoder().encode("<x:xmpmeta/>"), type: 1 }, { tag: 330, value: THUMB },
  { tag: 34665, value: { entries: [{ tag: 36867, value: "2026:01:01 00:00:00" }] } }, { tag: 34853, value: GPS_IFD },
], page(STRIP2, [{ tag: 285, value: "架空のページ名" }])));
const REMOVE = new Set(["T1", "T2", "T3", "T4"]);
const ids = (b: Uint8Array) => detectTiff(b).map((f) => f.typeId).sort();
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const find = (hay: Uint8Array, needle: Uint8Array) => {
  for (let i = 0; i + needle.length <= hay.length; i++) if (needle.every((x, k) => hay[i + k] === x)) return i;
  return -1;
};
const latin = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

test("detectTiff: T1〜T6 を見つける（II・MM）", () => {
  for (const e of ["II", "MM"] as const) expect(ids(ALL(e))).toEqual(["T1", "T2", "T3", "T3", "T4", "T5", "T6"]);
  const f = detectTiff(ALL("II"));
  expect(f.find((x) => x.typeId === "T5")).toMatchObject({ action: "review", severity: "high" });
  expect(f.find((x) => x.typeId === "T6")).toMatchObject({ action: "review" });
});

test("detectTiff: 画像だけの 1 ページの TIFF は 0 件", () => {
  expect(ids(buildTiff("II", page(STRIP1)))).toEqual([]);
});

test("整えると T1〜T4 は 0 件、値の字は残らず、画像のデータの SHA-256 は同じ", () => {
  for (const e of ["II", "MM"] as const) {
    const b = ALL(e);
    const out = sanitizeTiff(b, REMOVE);
    expect(out.length).toBe(b.length);
    const v = verifyTiff(b, out, REMOVE);
    expect(v.imageSame).toBe(true);
    expect(v.counts.filter((c) => c.action === "remove" && c.after > 0)).toEqual([]);
    expect(v.counts.find((c) => c.typeId === "T5")).toMatchObject({ before: 1, after: 1, action: "review" });
    expect(ids(out)).toEqual(["T5", "T6"]);
    const s = latin(out);
    for (const w of ["文書.tif", "架空社", "架空ソフト", "xmpmeta", "2026:01:01"]) expect(s).not.toContain(latin(new TextEncoder().encode(w)));
    const at = find(b, STRIP1);
    expect(at).toBeGreaterThan(0);
    expect(sha(out.subarray(at, at + 64))).toBe(sha(STRIP1));
  }
});

test("T3 だけを整えると T2 は残る", () => {
  const b = ALL("II");
  const v = verifyTiff(b, sanitizeTiff(b, new Set(["T3"])), new Set(["T3"]));
  expect(v.counts.find((c) => c.typeId === "T3")).toMatchObject({ before: 2, after: 0 });
  expect(v.counts.find((c) => c.typeId === "T2")).toMatchObject({ after: 1, kept: true });
});

test("画像のデータが 1 バイトでも変わると imageSame は false", () => {
  const b = ALL("II");
  const out = sanitizeTiff(b, REMOVE);
  out[find(b, STRIP2)] = 0;
  expect(verifyTiff(b, out, REMOVE).imageSame).toBe(false);
});

test("外す値が画像のデータと重なる細工は、保存させない", async () => {
  // Artist の値の位置を、画像のデータの位置に書き換える
  const b = buildTiff("II", page(STRIP1, [{ tag: 315, value: "架空 太郎さんの名前" }]));
  const dv = new DataView(b.buffer);
  const n = dv.getUint16(dv.getUint32(4, true), true);
  let strip = 0, artist = 0;
  for (let k = 0; k < n; k++) {
    const p = dv.getUint32(4, true) + 2 + 12 * k;
    if (dv.getUint16(p, true) === 273) strip = dv.getUint32(p + 8, true);
    if (dv.getUint16(p, true) === 315) artist = p;
  }
  dv.setUint32(artist + 8, strip, true);
  const err = await tiffHandler.tidy(b, new Set(["T2"]), { keepOrientation: true }).then(() => null, (e) => e);
  expect(err).toBeInstanceOf(HandlerError);
});

test("BigTIFF は調べられない（HandlerError と、その旨の文）", async () => {
  const b = new Uint8Array([0x49, 0x49, 43, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  expect(tiffHandler.accepts("a.tif", b)).toBe(true);
  const err = await tiffHandler.inspect(b).then(() => null, (e) => e);
  expect(err).toBeInstanceOf(HandlerError);
  expect(err.userMessage).toContain("BigTIFF");
});

test("循環する IFD・壊れた TIFF は止まらず unreadable", async () => {
  const b = buildTiff("II", page(STRIP1));
  const dv = new DataView(b.buffer);
  const first = dv.getUint32(4, true);
  dv.setUint32(first + 2 + 12 * dv.getUint16(first, true), first, true); // 次の IFD を自分に
  expect(ids(b)).toEqual([]);
  const err = await tiffHandler.inspect(b.subarray(0, 20)).then(() => null, (e) => e);
  expect(err).toMatchObject({ code: "unreadable" });
});

test("tiffHandler: II・MM の頭で見分け、T5・T6 は外せない（keepable）", () => {
  expect(tiffHandler.accepts("a", new Uint8Array([0x4d, 0x4d, 0, 42]))).toBe(true);
  expect(tiffHandler.accepts("a", new Uint8Array([0x4d, 0x4d, 0, 41]))).toBe(false);
});

test("scan.ts は tiff の ifd・detect・sanitize を import しない", () => {
  const src = readFileSync(new URL("../../../src/formats/tiff/scan.ts", import.meta.url), "utf8");
  expect(src).not.toMatch(/from "\.\/(ifd|detect|sanitize)/);
});

test("SubIFD の先の『次の IFD』も調べ、整える", () => {
  const hidden: Ifd = page(new Uint8Array(4).fill(0x44), [{ tag: 254, value: 1, type: 4 }], page(new Uint8Array(4).fill(0x55), [{ tag: 254, value: 1, type: 4 }, { tag: 315, value: "架空 隠れ太郎" }]));
  const b = buildTiff("II", page(STRIP1, [{ tag: 330, value: hidden }]));
  expect(ids(b)).toEqual(["T2", "T6", "T6"]);
  const out = sanitizeTiff(b, new Set(["T2"]));
  const v = verifyTiff(b, out, new Set(["T2"]));
  expect(v.counts.find((c) => c.typeId === "T2")).toMatchObject({ before: 1, after: 0 });
  expect(v.counts.find((c) => c.typeId === "T6")).toMatchObject({ before: 2, after: 2 });
  expect(v.imageSame).toBe(true);
  expect(latin(out)).not.toContain(latin(new TextEncoder().encode("隠れ太郎")));
});
