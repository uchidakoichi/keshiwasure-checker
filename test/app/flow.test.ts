// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { inspectFile, judgeOk, nameHits, outputName, tidyFile } from "../../src/app/app.ts";
import { buildExifPayload, buildJpeg } from "../helpers/jpeg-builder.ts";

const gps = () => buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation: 6 })] });

test("inspectFile: GPS 入り JPEG で J1 が1件", async () => {
  const s = await inspectFile("写真.jpg", gps());
  expect(s.error).toBeUndefined();
  expect(s.findings.filter((f) => f.typeId === "J1")).toHaveLength(1);
  expect(s.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect([...s.removeTypes]).toEqual(["J1"]);
});

test("inspectFile: 受け付けない形式（GIF）なら unsupported", async () => {
  const s = await inspectFile("写真.jpg", new TextEncoder().encode("GIF89a\0\0\0\0"));
  expect(s.error).toBe("unsupported");
});

test("inspectFile: 署名だけで中身の無い PNG なら unreadable", async () => {
  const s = await inspectFile("写真.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(s.error).toBe("unreadable");
});

test("inspectFile: 壊れた JPEG なら error", async () => {
  const b = gps();
  const s = await inspectFile("写真.jpg", b.subarray(0, b.length - 2));
  expect(s.error).toBe("unreadable");
});

test("tidyFile: J1 が 1→0 で ok", async () => {
  const t = await tidyFile(await inspectFile("写真.jpg", gps()), true);
  expect(t.result?.ok).toBe(true);
  expect(t.result?.counts).toEqual([{ typeId: "J1", before: 1, after: 0, action: "remove", kept: false }]);
  expect(t.result?.sha256).not.toBe(t.sha256);
});

test("tidyFile: J1 の印を外すと kept で ok（remove の型が無いため）", async () => {
  const s = await inspectFile("写真.jpg", gps());
  s.removeTypes.delete("J1");
  const t = await tidyFile(s, true);
  expect(t.result?.ok).toBe(true);
  expect(t.result?.counts[0]).toMatchObject({ kept: true, after: 1 });
});

test("outputName: 拡張子の前に _整え済み", () => {
  expect(outputName("a.b.JPG")).toBe("a.b_整え済み.JPG");
  expect(outputName("x")).toBe("x_整え済み");
});

test("judgeOk: 整える型が読み直しの結果に無ければ ok にしない", () => {
  expect(judgeOk(new Set(["J1"]), [])).toBe(false);
});

test("judgeOk: 整える型が 0 件になれば ok", () => {
  expect(judgeOk(new Set(["J1"]), [{ typeId: "J1", before: 1, after: 0, action: "remove", kept: false }])).toBe(true);
});

test("tidyFile: 印を外して残った型があれば keptLeft", async () => {
  const s = await inspectFile("写真.jpg", gps());
  s.removeTypes.delete("J1");
  expect((await tidyFile(s, true)).result?.keptLeft).toBe(true);
  expect((await tidyFile(await inspectFile("写真.jpg", gps()), true)).result?.keptLeft).toBe(false);
});

test("inspectFile: PDF と JPEG を続けて調べられる", async () => {
  const { readFileSync } = await import("node:fs");
  const { createPdfHandler } = await import("../../src/formats/pdf/index.ts");
  const { jpegHandler } = await import("../../src/formats/jpeg/index.ts");
  const { nodePdfEngine } = await import("../helpers/pdf-node-engine.ts");
  const handlers = [jpegHandler, createPdfHandler(async () => nodePdfEngine())];
  const pdf = new Uint8Array(readFileSync(new URL("../../vendor/omamori/demo/subtle-sample/subtle-sample.pdf", import.meta.url)));
  const a = await inspectFile("見本.pdf", pdf, handlers);
  const b = await inspectFile("写真.jpg", gps(), handlers);
  expect(a.format).toBe("pdf");
  expect(a.findings.some((f) => f.typeId === "p6-text")).toBe(true);
  expect(b.format).toBe("jpeg");
  expect([...b.removeTypes]).toEqual(["J1"]);
}, 120_000);

test("tidyFile: PDF で p9-attach の印を外すと kept", async () => {
  const { readFileSync } = await import("node:fs");
  const { createPdfHandler } = await import("../../src/formats/pdf/index.ts");
  const { nodePdfEngine } = await import("../helpers/pdf-node-engine.ts");
  const handlers = [createPdfHandler(async () => nodePdfEngine())];
  const pdf = new Uint8Array(readFileSync(new URL("../../vendor/omamori/fixtures/p9/p9-01-names-xlsx.pdf", import.meta.url)));
  const s = await inspectFile("添付.pdf", pdf, handlers);
  expect(s.removeTypes.has("p9-attach")).toBe(true);
  s.removeTypes.delete("p9-attach");
  const t = await tidyFile(s, true, handlers);
  expect(t.result?.counts.find((c) => c.typeId === "p9-attach")).toMatchObject({ kept: true, after: 1 });
  expect(t.result?.keptLeft).toBe(true);
}, 120_000);

test("tidyFile: 確認の型が整えたあとも残れば reviewLeft", async () => {
  const fake = { format: "jpeg" as const, accepts: () => true, keepable: () => true,
    inspect: async () => ({ findings: [{ format: "jpeg" as const, typeId: "X", severity: "check" as const, action: "review" as const, where: "" }], notChecked: [] }),
    tidy: async (b: Uint8Array) => ({ bytes: b, counts: [{ typeId: "X", before: 1, after: 1, action: "review" as const, kept: false }], notChecked: [], notDone: [] }) };
  const s = await inspectFile("a.jpg", gps(), [fake]);
  const t = await tidyFile(s, true, [fake]);
  expect(t.result?.ok).toBe(true);
  expect(t.result?.reviewLeft).toBe(true);
});

test("inspectFile: 調べられなかった型があれば notChecked に入る", async () => {
  const fake = { format: "jpeg" as const, accepts: () => true, keepable: () => true,
    inspect: async () => ({ findings: [], notChecked: [{ typeId: "Y", label: "ある種類", reason: "省きました" }] }),
    tidy: async (b: Uint8Array) => ({ bytes: b, counts: [], notChecked: [], notDone: [] }) };
  expect((await inspectFile("a.jpg", gps(), [fake])).notChecked).toEqual([{ typeId: "Y", label: "ある種類", reason: "省きました" }]);
});

test("tidyFile: 外せない型は、印を外されても整える", async () => {
  const { readFileSync } = await import("node:fs");
  const { createPdfHandler } = await import("../../src/formats/pdf/index.ts");
  const { nodePdfEngine } = await import("../helpers/pdf-node-engine.ts");
  const handlers = [createPdfHandler(async () => nodePdfEngine())];
  const pdf = new Uint8Array(readFileSync(new URL("../../vendor/omamori/demo/subtle-sample/subtle-sample.pdf", import.meta.url)));
  const s = await inspectFile("見本.pdf", pdf, handlers);
  expect(s.keepableTypes.has("p6-text")).toBe(false);
  s.removeTypes.delete("p6-text");
  const t = await tidyFile(s, true, handlers);
  expect(t.result?.counts.find((c) => c.typeId === "p6-text")).toMatchObject({ after: 0, kept: false });
}, 120_000);

test("inspectFile: JPEG と PDF の両方に当てはまるファイルは断る", async () => {
  const { createPdfHandler } = await import("../../src/formats/pdf/index.ts");
  const { jpegHandler } = await import("../../src/formats/jpeg/index.ts");
  const { nodePdfEngine } = await import("../helpers/pdf-node-engine.ts");
  const handlers = [jpegHandler, createPdfHandler(async () => nodePdfEngine())];
  const j = gps();
  const com = new Uint8Array([0xff, 0xfe, 0x00, 0x0a, ...new TextEncoder().encode("%PDF-1.7")]);
  const poly = new Uint8Array([...j.subarray(0, 2), ...com, ...j.subarray(2)]);
  const s = await inspectFile("写真.jpg", poly, handlers);
  expect(s.error).toBe("ambiguous");
  expect(s.findings).toEqual([]);
});

test("tidyFile: JPEG の Exif の中の型は、1 つを整えればまとめて整える", async () => {
  const { buildTiff, GPS_IFD } = await import("../helpers/tiff-builder.ts");
  const { ascii, concat } = await import("../helpers/jpeg-builder.ts");
  const e = concat([ascii("Exif\0\0"), buildTiff("II", { entries: [{ tag: 271, value: "架空社" }, { tag: 34853, value: GPS_IFD }] })]);
  const s = await inspectFile("写真.jpg", buildJpeg({ exif: [e] }));
  s.removeTypes.delete("J2");
  const t = await tidyFile(s, true);
  expect(t.result?.counts.find((c) => c.typeId === "J2")).toMatchObject({ after: 0, kept: false });
  expect(t.result?.ok).toBe(true);
});

test("inspectFile: TIFF はページの数を持ち、2 ページ目以降は確認だけ", async () => {
  const { buildTiff } = await import("../helpers/tiff-builder.ts");
  const page = (next?: import("../helpers/tiff-builder.ts").Ifd) => ({ entries: [{ tag: 256, value: 1 }, { tag: 257, value: 1 }, { tag: 273, value: { blob: new Uint8Array(4) } }, { tag: 279, value: 4, type: 4 }], next });
  const s = await inspectFile("スキャン.tif", buildTiff("II", page(page(page()))));
  expect(s.format).toBe("tiff");
  expect(s.pages).toBe(3);
  expect(s.findings.filter((f) => f.typeId === "T5")).toHaveLength(2);
  const t = await tidyFile(s, true);
  expect(t.result?.reviewLeft).toBe(true);
});

test("inspectFile: ファイル名の個人情報らしい字・禁止語は F1（確認だけ）。見つけた字は伏せずに見せる", async () => {
  const s = await inspectFile("部外秘_090-3141-5926.jpg", buildJpeg());
  const f1 = s.findings.filter((f) => f.typeId === "F1");
  expect(f1.map((f) => f.action)).toEqual(["review", "review"]);
  expect(f1.map((f) => f.preview).sort()).toEqual(["部外秘", "部外秘_090-3141-5926.jpg"]);
  expect(s.removeTypes.size).toBe(0);
});

test("inspectFile: 足した禁止語（設定）も、ファイル名に効く", async () => {
  const s = await inspectFile("架空案件の資料.jpg", buildJpeg(), undefined, { words: ["架空案件"], paths: [] });
  expect(s.findings.map((f) => f.typeId)).toEqual(["F1"]);
});

test("tidyFile: F1 の後の数は、保存の名前で数え直す", async () => {
  const s = await inspectFile("部外秘_写真.jpg", gps());
  const t = await tidyFile(s, true);
  expect(t.result?.counts.find((c) => c.typeId === "F1")).toMatchObject({ before: 1, after: 1, action: "review" });
  expect(t.result?.reviewLeft).toBe(true);
  s.saveName = "写真.jpg";
  const u = await tidyFile(s, true);
  expect(u.result?.counts.find((c) => c.typeId === "F1")).toMatchObject({ before: 1, after: 0 });
});

test("nameHits: 保存の名前に候補があるか", () => {
  expect(nameHits("090-3141-5926の写真.jpg")).toBeGreaterThan(0);
  expect(nameHits("写真.jpg")).toBe(0);
});

test("inspectFile: CSV は csv、TXT は txt の形式で、確認だけ（整える型は無い）", async () => {
  const c = await inspectFile("名簿.csv", new TextEncoder().encode("氏名\n架空 太郎\n"));
  expect(c.format).toBe("csv");
  expect(c.findings.map((f) => f.typeId)).toContain("S2");
  expect(c.removeTypes.size).toBe(0);
  const t = await inspectFile("メモ.txt", new TextEncoder().encode("部外秘\n"));
  expect(t.format).toBe("txt");
  expect(t.findings.map((f) => f.typeId)).toEqual(["S3"]);
});
