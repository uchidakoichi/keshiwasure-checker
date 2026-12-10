// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { openArchive, writeArchive, ZipError, ZIP_LIMITS } from "../../../src/formats/zip/archive.ts";
import { buildZip, extraField, SJIS_NIHONGO_TXT, unicodePath } from "../../helpers/zip-builder.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof ZipError ? e.code : String(e);
  }
  return "ok";
};

describe("openArchive：名前", () => {
  it("Shift_JIS（印なし）・Unicode Path 付き・UTF-8 の印付きが、同じ日本語名で読める", () => {
    const z = buildZip([
      { name: SJIS_NIHONGO_TXT, data: enc("a") },
      { name: new Uint8Array([...SJIS_NIHONGO_TXT.slice(0, -4), 0x2e, 0x63, 0x73, 0x76]), extra: unicodePath(new Uint8Array([...SJIS_NIHONGO_TXT.slice(0, -4), 0x2e, 0x63, 0x73, 0x76]), "日本語.csv"), data: enc("b") },
      { name: "フォルダ/日本語.md", flags: 0x800, data: enc("c") },
    ]);
    const a = openArchive(z);
    expect(a.entries.map((e) => e.name)).toEqual(["日本語.txt", "日本語.csv", "フォルダ/日本語.md"]);
    expect(a.entries.map((e) => e.nameWasSjis)).toEqual([true, false, false]);
  });

  it("Unicode Path の CRC が名前と合わなければ使わない", () => {
    const z = buildZip([{ name: SJIS_NIHONGO_TXT, extra: unicodePath(enc("other"), "偽の名前.txt") }]);
    expect(openArchive(z).entries[0]!.name).toBe("日本語.txt");
  });

  it.each([["../a.txt"], ["/a.txt"], ["a\\b.txt"], ["a/../../b"], ["C:/a.txt"]])("危ない名前 %s は読めない", (n) => {
    expect(code(() => openArchive(buildZip([{ name: n, flags: 0x800 }])))).toBe("unreadable");
  });

  it("同じ名前が 2 つ → 読めない。大文字と小文字だけ違うものは許す", () => {
    expect(code(() => openArchive(buildZip([{ name: "a.txt" }, { name: "a.txt" }])))).toBe("unreadable");
    expect(openArchive(buildZip([{ name: "a.txt" }, { name: "A.txt" }])).entries).toHaveLength(2);
  });
});

describe("openArchive：コメント・付加の欄・印", () => {
  it("ZIP 全体のコメント・項目のコメント・付加の欄の番号・暗号化・フォルダが読める", () => {
    const z = buildZip([
      { name: "d/", method: 0 },
      { name: "a.txt", data: enc("x"), extra: new Uint8Array([...extraField(0x000a, new Array(32).fill(0)), ...extraField(0x7875, [1, 4, 0xe8, 3, 0, 0, 4, 0xe8, 3, 0, 0])]), comment: enc("memo") },
      { name: "s.bin", flags: 1, data: enc("secret") },
    ], "zip comment");
    const a = openArchive(z);
    expect(new TextDecoder().decode(a.comment)).toBe("zip comment");
    expect(a.entries[0]).toMatchObject({ dir: true });
    expect(a.entries[1]).toMatchObject({ extraIds: [0x000a, 0x7875], commentLength: 4, encrypted: false });
    expect(a.entries[2]).toMatchObject({ encrypted: true });
    expect(new TextDecoder().decode(a.read(a.entries[1]!))).toBe("x");
  });

  it("暗号化された項目は read で読めない", () => {
    const a = openArchive(buildZip([{ name: "s.bin", flags: 1, data: enc("secret") }]));
    expect(code(() => a.read(a.entries[0]!))).toBe("unreadable");
  });
});

describe("openArchive：守り", () => {
  it("宣言より大きく解ける・CRC 違い → read で読めない", () => {
    const big = openArchive(buildZip([{ name: "a.txt", data: enc("x".repeat(1000)), declaredUsize: 10 }]));
    expect(code(() => big.read(big.entries[0]!))).toBe("unreadable");
    const bad = openArchive(buildZip([{ name: "a.txt", data: enc("hello"), crc: 1 }]));
    expect(code(() => bad.read(bad.entries[0]!))).toBe("unreadable");
  });

  it("展開後の合計が 2GB を超える（宣言の値）→ 大きすぎる", () => {
    const half = ZIP_LIMITS.total / 2 + 1;
    // 圧縮率で先に止まらないよう、stored で宣言だけ大きくする
    const z = buildZip([{ name: "a", method: 0, declaredUsize: half }, { name: "b", method: 0, declaredUsize: half }]);
    expect(code(() => openArchive(z))).toBe("tooBig");
  });

  it("ファイルの数が 1 万を超える → 大きすぎる", () => {
    const items = Array.from({ length: ZIP_LIMITS.entries + 1 }, (_, i) => ({ name: `f${i}`, method: 0 as const }));
    expect(code(() => openArchive(buildZip(items)))).toBe("tooBig");
  });

  it("展開後 1MB 以上で圧縮率 100 倍超 → 大きすぎる。1MB 未満なら止めない", () => {
    expect(code(() => openArchive(buildZip([{ name: "bomb", data: new Uint8Array(2 * 1024 * 1024) }])))).toBe("tooBig");
    expect(code(() => openArchive(buildZip([{ name: "small", data: new Uint8Array(512 * 1024) }])))).toBe("ok");
  });

  it("ZIP64 の印 → 大きすぎる。目録が途中で切れている → 読めない。ZIP でない → 読めない", () => {
    expect(code(() => openArchive(buildZip([{ name: "a" }], "", { zip64Marker: true })))).toBe("tooBig");
    const z = buildZip([{ name: "a.txt", data: enc("x") }, { name: "b.txt", data: enc("y") }]);
    const cut = new Uint8Array([...z.subarray(0, z.length - 22 - 20), ...z.subarray(z.length - 22)]);
    expect(code(() => openArchive(cut))).toBe("unreadable");
    expect(code(() => openArchive(enc("not a zip")))).toBe("unreadable");
  });
});

describe("writeArchive", () => {
  it("名前・中身・時刻を保ち、ビット 11 を立て、付加の欄とコメントを書かない", () => {
    const src = openArchive(buildZip([
      { name: "d/", method: 0 },
      { name: SJIS_NIHONGO_TXT, data: enc("本文"), extra: extraField(0x000a, new Array(32).fill(0)), dosTime: 0x1234, dosDate: 0x5678 },
    ], "c"));
    const out = writeArchive(src.entries.map((e) => ({ name: e.name, dir: e.dir, data: e.dir ? undefined : src.read(e), dosTime: e.dosTime, dosDate: e.dosDate })));
    const b = openArchive(out);
    expect(b.entries.map((e) => [e.name, e.dir, e.dosTime, e.dosDate, e.extraIds.length, e.commentLength, e.flags & 0x800])).toEqual([
      ["d/", true, 0x6000, 0x5b86, 0, 0, 0x800],
      ["日本語.txt", false, 0x1234, 0x5678, 0, 0, 0x800],
    ]);
    expect(b.comment.length).toBe(0);
    expect(new TextDecoder().decode(b.read(b.entries[1]!))).toBe("本文");
  });
});

describe("最終の見直しの指摘", () => {
  it("印の無い UTF-8 の名前（Mac で作った ZIP）は UTF-8 として読む。UTF-8 でも Shift_JIS でも読めなければ読めない", () => {
    const a = openArchive(buildZip([{ name: "資料.txt", data: enc("x") }]));
    expect(a.entries[0]!.name).toBe("資料.txt");
    expect(a.entries[0]!.nameWasSjis).toBe(false);
    expect(code(() => openArchive(buildZip([{ name: new Uint8Array([0x82, 0xff, 0x2e, 0x74]) }])))).toBe("unreadable");
  });

  it("目録に無いデータ（後ろ・前・項目の間）を数える。普通の ZIP は 0", () => {
    const z = buildZip([{ name: "a.txt", data: enc("x") }, { name: "b.txt", data: enc("y") }]);
    expect(openArchive(z).strayBytes).toBe(0);
    expect(openArchive(writeArchive([{ name: "a.txt", dir: false, data: enc("x"), dosTime: 0, dosDate: 0x21 }])).strayBytes).toBe(0);
    // 後ろに付け足す（終わりの目録のコメントの長さはそのまま）
    const tail = new Uint8Array([...z, ...enc("SECRET")]);
    // 後ろに付けると終わりの目録が最後でなくなるので、付け足しの分を数える
    expect(openArchive(tail).strayBytes).toBe(6);
  });

  it("データ記述子（汎用フラグのビット 3）の分は目録に無いデータに数えない", () => {
    const z = buildZip([{ name: "a.txt", data: enc("x"), flags: 8, descriptor: true }]);
    expect(openArchive(z).strayBytes).toBe(0);
  });

  it("小さなファイルに分けた爆弾：全体で 100 倍を超え、展開後 1MB 以上なら大きすぎる", () => {
    const items = Array.from({ length: 20 }, (_, i) => ({ name: `f${i}`, data: new Uint8Array(ZIP_LIMITS.ratioFrom - 1) }));
    expect(code(() => openArchive(buildZip(items)))).toBe("tooBig");
  });
});

describe("隠れたデータ（自動のセキュリティの見直しの指摘）", () => {
  it("中央の目録の中に、項目の後ろに詰めたバイトを数える", () => {
    expect(openArchive(buildZip([{ name: "a.txt", data: enc("x") }], "", { cdPad: enc("HIDDEN") })).strayBytes).toBe(6);
  });

  it("ビット 3 があっても、後ろのバイトが目録の CRC・大きさと合わなければデータ記述子と見なさない", () => {
    const fake = new Uint8Array(16).fill(0x41);
    expect(openArchive(buildZip([{ name: "a.txt", data: enc("x"), flags: 8, after: fake }])).strayBytes).toBe(16);
  });
});

