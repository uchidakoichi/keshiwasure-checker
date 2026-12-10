// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { inspectFile, tidyFile, type FileState } from "../../src/app/app.ts";
import { allRecordRows, csvCell, formatTime, recordFileName, recordRows, toCsv, RECORD_COLUMNS } from "../../src/app/record.ts";
import { buildExifPayload, buildJpeg } from "../helpers/jpeg-builder.ts";

const gps = () => buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation: 6 })] });
const meta = { dept: "架空課", checker: "架空 太郎", destination: "ホームページ" };
const NOW = new Date(2026, 11, 5, 14, 3).getTime();

test("整えたファイル：型ごとに 1 行で、前→後・扱い・両方の SHA-256・保存の名前が入る", async () => {
  const t = await tidyFile(await inspectFile("写真.jpg", gps()), true);
  const rows = recordRows(t, meta, "0.8.0", NOW);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ typeId: "J1", typeName: "写真の位置情報", before: "1", after: "0", handling: "整えた", format: "JPEG", saveName: "写真_整え済み.jpg", dept: "架空課", version: "0.8.0" });
  expect(rows[0]!.sha256Before).toBe(t.sha256);
  expect(rows[0]!.sha256After).toBe(t.result!.sha256);
  expect(rows[0]!.sha256After).not.toBe(rows[0]!.sha256Before);
});

test("印を外した型は「印を外して残した」", async () => {
  const s = await inspectFile("写真.jpg", gps());
  s.removeTypes.delete("J1");
  const rows = recordRows(await tidyFile(s, true), meta, "v", NOW);
  expect(rows[0]).toMatchObject({ typeId: "J1", before: "1", after: "1", handling: "印を外して残した" });
});

test("まだ整えていないファイル：前の件数だけで「まだ整えていない」。保存の名前と後の SHA-256 は空", async () => {
  const rows = recordRows(await inspectFile("写真.jpg", gps()), meta, "v", NOW);
  expect(rows[0]).toMatchObject({ typeId: "J1", before: "1", after: "", handling: "まだ整えていない", saveName: "", sha256After: "" });
});

test("読めなかったファイルも 1 行になる（「見つからず」にしない）", async () => {
  const rows = recordRows(await inspectFile("写真.jpg", new TextEncoder().encode("GIF89a\0\0\0\0")), meta, "v", NOW);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ typeId: "", handling: "調べられず（エラー）", typeName: "この形式はまだ調べられません。" });
});

test("何も見つからなかったファイルは「見つからず（調べた項目）」の 1 行", () => {
  const s = { name: "a.txt", format: "txt", sha256: "0".repeat(64), findings: [], notChecked: [], removeTypes: new Set(), keepableTypes: new Set(), rules: { words: [], paths: [] }, checkedAt: NOW } as FileState;
  expect(recordRows(s, meta, "v", NOW)).toEqual([expect.objectContaining({ handling: "見つからず（調べた項目）", before: "0", after: "", format: "テキスト" })]);
});

test("調べられなかった型・確認だけ・警告・片付けられなかった所・読み直しで調べられなかった型を、それぞれの扱いで残す", () => {
  const s = {
    name: "b.pdf", format: "pdf", sha256: "a".repeat(64), rules: { words: [], paths: [] }, checkedAt: NOW,
    findings: [], notChecked: [{ typeId: "P13", label: "個人情報", reason: "省きました" }], removeTypes: new Set(["p1"]), keepableTypes: new Set(),
    result: {
      sha256: "b".repeat(64), ok: false, keptLeft: false, reviewLeft: true, notDone: ["1 ページ目"],
      notChecked: [{ typeId: "p1", label: "見せかけの黒塗り", reason: "時間切れ" }],
      counts: [
        { typeId: "p1", before: 2, after: 2, action: "remove", kept: false },
        { typeId: "C1", before: 3, after: 3, action: "review", kept: false },
        { typeId: "O7", before: 1, after: 1, action: "warn", kept: false },
      ],
    },
  } as unknown as FileState;
  const rows = recordRows(s, meta, "v", NOW);
  expect(rows.map((r) => [r.typeId, r.handling, r.after])).toEqual([
    ["p1", "読み直しで調べられず（保存しない）", ""],
    ["C1", "確認のみ", "3"],
    ["O7", "警告", "1"],
    ["", "片付けられず", ""],
    ["P13", "調べられず", ""],
  ]);
  expect(rows.every((r) => r.saveName === "")).toBe(true); // ok でないので保存の名前は入れない
});

test("記録には見つけた字（preview）と場所を入れない", async () => {
  const s = await inspectFile("写真.jpg", gps());
  s.findings[0]!.preview = "架空の秘密の字";
  s.findings[0]!.where = "架空の場所";
  const csv = new TextDecoder().decode(toCsv(recordRows(s, meta, "v", NOW)));
  expect(csv).not.toContain("架空の秘密の字");
  expect(csv).not.toContain("架空の場所");
});

test("CSV：BOM 付き UTF-8・CRLF・見出しは 15 列", async () => {
  const t = await tidyFile(await inspectFile("写真.jpg", gps()), true);
  const b = toCsv(allRecordRows([t, t], meta, "0.8.0", NOW));
  expect([...b.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = new TextDecoder().decode(b.subarray(3));
  const lines = text.split("\r\n");
  expect(lines).toHaveLength(4); // 見出し・2 行・最後の空
  expect(lines[0]).toBe("確認日時,所属,確認者,公開先,ファイル名,保存の名前,形式,元の SHA-256,整えたあとの SHA-256,型,型の名前,整える前の件数,整えたあとの件数,扱い,アプリの版");
  expect(lines[1]!.split(",")).toHaveLength(RECORD_COLUMNS.length);
  expect(text).not.toMatch(/[^\r]\n/);
});

test("CSV の値：区切り・引用符・改行は囲み、Excel が式として読む頭の字には ' を付ける", () => {
  expect(csvCell("a,b")).toBe('"a,b"');
  expect(csvCell('a"b')).toBe('"a""b"');
  expect(csvCell("a\nb")).toBe('"a\nb"');
  expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
  expect(csvCell("+1")).toBe("'+1");
  expect(csvCell("-1")).toBe("'-1");
  expect(csvCell("@a")).toBe("'@a");
  expect(csvCell("=a,b")).toBe(`"'=a,b"`);
  expect(csvCell("写真.jpg")).toBe("写真.jpg");
});

test("時刻と記録の名前", () => {
  expect(formatTime(NOW)).toBe("2026-12-05 14:03");
  expect(recordFileName(NOW)).toBe("確認の記録_20261205-1403.csv");
});

test("確認日時は、整えた時刻（無ければ記録を作った時刻）", async () => {
  const s = await inspectFile("写真.jpg", gps());
  s.checkedAt = new Date(2026, 0, 2, 3, 4).getTime();
  expect(recordRows(s, meta, "v", NOW)[0]!.checkedAt).toBe("2026-01-02 03:04");
  delete s.checkedAt;
  expect(recordRows(s, meta, "v", NOW)[0]!.checkedAt).toBe("2026-12-05 14:03");
});

test("保存の名前は、実際に保存した名前（まとめて保存の (2) など）を出す（レビューで見つけた）", async () => {
  const t = await tidyFile(await inspectFile("写真.jpg", gps()), true);
  t.savedAs = "写真_整え済み (2).jpg";
  expect(recordRows(t, meta, "v", NOW)[0]!.saveName).toBe("写真_整え済み (2).jpg");
});

test("整え直したら、前に保存したこと（保存の名前・保存した時刻）は消える", async () => {
  const t = await tidyFile(await inspectFile("写真.jpg", gps()), true);
  t.savedAs = "古い.jpg"; t.savedAt = NOW;
  const again = await tidyFile(t, true);
  expect(again.savedAs).toBeUndefined();
  expect(again.savedAt).toBeUndefined();
  expect(recordRows(again, meta, "v", NOW)[0]!.saveName).toBe("写真_整え済み.jpg");
});
