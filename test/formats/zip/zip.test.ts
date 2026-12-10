// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import { HandlerError, type FormatHandler } from "../../../src/formats/handler.ts";
import { HANDLERS } from "../../../src/formats/handlers.ts";
import { openArchive } from "../../../src/formats/zip/archive.ts";
import { createZipHandler } from "../../../src/formats/zip/index.ts";
import { buildExifPayload, buildJpeg } from "../../helpers/jpeg-builder.ts";
import { sampleDocx, sampleXlsx } from "../../helpers/office-samples.ts";
import { buildZip, extraField } from "../../helpers/zip-builder.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const UTF8 = 0x800;
const gps = () => buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] });
const csv = () => enc("氏名,電話\n架空 太郎,090-1234-5678\n");
const ids = (fs: { typeId: string }[]) => new Set(fs.map((f) => f.typeId));
const count = (s: Awaited<ReturnType<typeof tidyFile>>, id: string) => s.result?.counts.find((c) => c.typeId === id);

describe("Z1：中のファイルに各形式の処理をかける", () => {
  it("JPEG・docx・CSV の型が中のファイル名付きで出て、整えると J1・O1 は 0 件、S は確認で残る", async () => {
    const z = buildZip([
      { name: "写真/a.jpg", flags: UTF8, data: gps() },
      { name: "文書.docx", flags: UTF8, data: sampleDocx() },
      { name: "名簿.csv", flags: UTF8, data: csv() },
    ]);
    const s = await inspectFile("まとめ.zip", z);
    expect(s.error).toBeUndefined();
    expect(s.format).toBe("zip");
    const j1 = s.findings.find((f) => f.typeId === "J1")!;
    expect(j1.inner?.path).toBe("写真/a.jpg");
    expect(j1.where.startsWith("写真/a.jpg・")).toBe(true);
    for (const id of ["J1", "O1", "S2"]) expect(ids(s.findings).has(id)).toBe(true);
    const t = await tidyFile(s, true);
    expect(t.tidyError).toBeUndefined();
    expect(count(t, "J1")).toMatchObject({ after: 0, kept: false });
    expect(count(t, "O1")).toMatchObject({ after: 0, kept: false });
    expect(count(t, "S2")!.after).toBeGreaterThan(0);
    expect(t.result!.ok).toBe(true);
    // 書き出した ZIP の名前は元のまま
    expect(openArchive(t.result!.bytes!).entries.map((e) => e.name)).toEqual(["写真/a.jpg", "文書.docx", "名簿.csv"]);
  });

  it("2 つの docx の O1 は足し合わせて 1 行の前→後になる", async () => {
    const one = await inspectFile("a.zip", buildZip([{ name: "a.docx", data: sampleDocx() }]));
    const two = await inspectFile("b.zip", buildZip([{ name: "a.docx", data: sampleDocx() }, { name: "b.docx", data: sampleDocx() }]));
    const n = one.findings.filter((f) => f.typeId === "O1" && f.action === "remove").length;
    const t = await tidyFile(two, true);
    expect(count(t, "O1")).toMatchObject({ before: n * 2, after: 0 });
  });

  it("中のファイルの F1 は出さず、名前は Z4 で調べる", async () => {
    const s = await inspectFile("a.zip", buildZip([{ name: "部外秘_資料.txt", flags: UTF8, data: enc("本文") }, { name: "部外秘/", flags: UTF8, method: 0 }]));
    expect(s.findings.some((f) => f.typeId === "F1")).toBe(false);
    expect(s.findings.filter((f) => f.typeId === "Z4")).toHaveLength(2);
    expect(s.findings.find((f) => f.typeId === "Z4")).toMatchObject({ action: "review", format: "zip" });
  });
});

describe("Z2・Z3", () => {
  it("余計なファイルとコメント・付加の欄が見つかり、整えると 0 件。空になったフォルダの項目は残す", async () => {
    const z = buildZip([
      { name: "写真/", flags: UTF8, method: 0 },
      { name: "写真/Thumbs.db", flags: UTF8, data: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) },
      { name: "desktop.ini", data: enc("[.ShellClassInfo]") },
      { name: ".DS_Store", data: enc("Bud1") },
      { name: "__MACOSX/._a.txt", data: enc("x") },
      { name: "a.txt", data: enc("本文"), extra: extraField(0x000a, new Array(32).fill(0)), comment: enc("memo") },
    ], "zip のコメント");
    const s = await inspectFile("a.zip", z);
    expect(s.findings.filter((f) => f.typeId === "Z2")).toHaveLength(4);
    expect(s.findings.filter((f) => f.typeId === "Z3")).toHaveLength(2);
    // Z3 は書き出すと必ず外れるので、印を外させない
    expect([s.keepableTypes.has("Z2"), s.keepableTypes.has("Z3")]).toEqual([true, false]);
    const t = await tidyFile(s, true);
    expect(count(t, "Z2")).toMatchObject({ before: 4, after: 0 });
    expect(count(t, "Z3")).toMatchObject({ before: 2, after: 0 });
    const out = openArchive(t.result!.bytes!);
    expect(out.entries.map((e) => e.name)).toEqual(["写真/", "a.txt"]);
    expect(out.comment.length).toBe(0);
    expect(out.entries.every((e) => e.extraIds.length === 0 && e.commentLength === 0)).toBe(true);
  });

  it("目録に無いデータは Z3 として見つかり、整えると 0 件", async () => {
    const z = buildZip([{ name: "a.txt", data: enc("本文") }]);
    const s = await inspectFile("a.zip", new Uint8Array([...z, ...enc("SECRET 架空太郎")]));
    expect(s.findings.filter((f) => f.typeId === "Z3")).toHaveLength(1);
    const t = await tidyFile(s, true);
    expect(count(t, "Z3")).toMatchObject({ before: 1, after: 0 });
    expect(t.result!.ok).toBe(true);
  });

  it("Z2 の印を外せば残す", async () => {
    const s = await inspectFile("a.zip", buildZip([{ name: "Thumbs.db", data: enc("x") }, { name: "a.txt", data: enc("y") }]));
    s.removeTypes.delete("Z2");
    const t = await tidyFile(s, true);
    expect(count(t, "Z2")).toMatchObject({ after: 1, kept: true });
    expect(openArchive(t.result!.bytes!).entries.map((e) => e.name)).toEqual(["Thumbs.db", "a.txt"]);
  });
});

describe("Z5：調べられないファイル", () => {
  it("暗号化・対応しない形式・パスワード付きの Office・2 段目の ZIP が名前付きで出る", async () => {
    const inner2 = buildZip([{ name: "deep.jpg", data: gps() }]);
    const inner1 = buildZip([{ name: "inner2.zip", data: inner2 }, { name: "b.jpg", data: gps() }]);
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(504).fill(0)]);
    const s = await inspectFile("a.zip", buildZip([
      { name: "s.txt", flags: 1, data: enc("secret") },
      { name: "tool.exe", data: enc("MZ\0\0") },
      { name: "pw.docx", data: ole },
      { name: "inner1.zip", data: inner1 },
    ]));
    const z5 = s.findings.filter((f) => f.typeId === "Z5").map((f) => f.where.split("・")[0]);
    expect(z5.sort()).toEqual(["inner1.zip/inner2.zip", "pw.docx", "s.txt", "tool.exe"].sort());
    // 1 段目の ZIP の中は調べる
    expect(s.findings.some((f) => f.typeId === "J1" && f.inner?.path === "inner1.zip/b.jpg")).toBe(true);
    // 暗号化があれば「調べられなかった」に出す（「見つかりませんでした」と言わない）
    expect(s.notChecked.length).toBeGreaterThan(0);
  });

  it("全部が暗号化されていても 0 件とは言わない。整えることはできない", async () => {
    const s = await inspectFile("a.zip", buildZip([{ name: "a.jpg", flags: 1, data: gps() }]));
    expect(s.notChecked.length).toBeGreaterThan(0);
    expect(s.findings.some((f) => f.typeId === "Z5")).toBe(true);
  });

  it("暗号化されたファイルがあると、整えると保存させない", async () => {
    const s = await inspectFile("a.zip", buildZip([{ name: "a.jpg", data: gps() }, { name: "s.txt", flags: 1, data: enc("x") }]));
    const t = await tidyFile(s, true);
    expect(t.tidyError).toBe("unreadable");
    expect(t.tidyErrorMessage).toContain("暗号化");
  });
});

describe("中のファイルを整えられないとき・守り", () => {
  it("中の 1 つの整えが失敗すると、ZIP 全体を保存させず、中のファイル名を示す", async () => {
    const jpeg = HANDLERS.find((h) => h.format === "jpeg")!;
    const broken: FormatHandler = { ...jpeg, tidy: async () => { throw new HandlerError("unreadable", "わざと"); } };
    const zip = createZipHandler(() => [broken]);
    const s = await inspectFile("a.zip", buildZip([{ name: "a.jpg", data: gps() }]), [zip]);
    const t = await tidyFile(s, true, [zip]);
    expect(t.tidyError).toBe("unreadable");
    expect(t.tidyErrorMessage).toContain("a.jpg");
  });

  it("整えた中のファイルが読み直しで読めないとき、「0 件」と言わずに保存させない", async () => {
    const jpeg = HANDLERS.find((h) => h.format === "jpeg")!;
    const original = gps();
    const same = (b: Uint8Array) => b.length === original.length && b.every((x, i) => x === original[i]);
    const fragile: FormatHandler = { ...jpeg, inspect: async (b, ctx) => { if (!same(b)) throw new HandlerError("unreadable"); return jpeg.inspect(b, ctx); } };
    const zip = createZipHandler(() => [fragile]);
    const s = await inspectFile("a.zip", buildZip([{ name: "a.jpg", data: original }]), [zip]);
    const t = await tidyFile(s, true, [zip]);
    expect(t.result?.ok).not.toBe(true);
    expect(t.tidyError).toBe("unreadable");
    expect(t.tidyErrorMessage).toContain("a.jpg");
  });

  it("整える前の 2 回目の読み取りで中のファイルが読めないとき、元のまま写さずに保存させない", async () => {
    const jpeg = HANDLERS.find((h) => h.format === "jpeg")!;
    let calls = 0;
    const flaky: FormatHandler = { ...jpeg, inspect: async (b, ctx) => { if (++calls >= 3) throw new HandlerError("timeout"); return jpeg.inspect(b, ctx); } };
    const zip = createZipHandler(() => [flaky]);
    const s = await inspectFile("a.zip", buildZip([{ name: "a.jpg", data: gps() }]), [zip]);
    const t = await tidyFile(s, true, [zip]);
    expect(t.result?.ok).not.toBe(true);
    expect(t.tidyError).toBeDefined();
  });

  it("圧縮率の爆弾・危ない名前 → 大きすぎる／読めない（止まらない）", async () => {
    const bomb = await inspectFile("a.zip", buildZip([{ name: "z", data: new Uint8Array(8 * 1024 * 1024) }]));
    expect(bomb.error).toBe("unreadable");
    expect(bomb.errorMessage).toContain("大きすぎる");
    const bad = await inspectFile("a.zip", buildZip([{ name: "../x.txt", data: enc("x") }]));
    expect(bad.error).toBe("unreadable");
  });

  it("型の番号は、形式どうしで別の意味に使われていない", async () => {
    const formatsOf = new Map<string, Set<string>>();
    for (const [name, bytes] of [["a.jpg", gps()], ["a.docx", sampleDocx()], ["a.xlsx", sampleXlsx()], ["a.csv", csv()], ["a.zip", buildZip([{ name: "Thumbs.db", data: enc("x") }])]] as const) {
      const s = await inspectFile(name, bytes);
      for (const f of s.findings) formatsOf.set(f.typeId, new Set([...(formatsOf.get(f.typeId) ?? []), name.split(".")[1]!]));
    }
    const shared = new Set(["C1", "C2", "F1", "O1", "O2", "O3", "O4", "O5", "O6", "O7"]);
    for (const [id, fs] of formatsOf) if (!shared.has(id)) expect([id, fs.size]).toEqual([id, 1]);
  });
});
