// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../src/app/app.ts";
import { needsLook, safeFileName, savable, saveAll, tidyable, tidyAll, uniqueName, type DirLike } from "../../src/app/batch.ts";
import { buildExifPayload, buildJpeg } from "../helpers/jpeg-builder.ts";

const gps = () => buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation: 6 })] });

/** 名前（小文字にしない）と中身を持つ、保存先のフォルダの代わり */
function fakeDir(existing: string[] = [], failOn?: string) {
  const files = new Map<string, Uint8Array>(existing.map((n) => [n, new Uint8Array([1])]));
  const aborted: string[] = [];
  const dir: DirLike = {
    async getFileHandle(name, o) {
      // Windows と同じく、大文字と小文字を区別しない
      const hit = [...files.keys()].find((k) => k.toLowerCase() === name.toLowerCase());
      if (!hit && !o?.create) throw new DOMException("x", "NotFoundError");
      // 本物と同じく、create で無いときは、その時点で空のファイルができる
      if (!hit) files.set(name, new Uint8Array(0));
      return {
        async createWritable() {
          let buf: Uint8Array | undefined;
          return {
            async write(d) {
              if (name === failOn) throw new DOMException("x", "NoModificationAllowedError");
              buf = d instanceof Blob ? new Uint8Array(await d.arrayBuffer()) : d;
            },
            async close() { files.set(name, buf!); },
            async abort() { aborted.push(name); },
          };
        },
      };
    },
    async removeEntry(name) {
      const hit = [...files.keys()].find((k) => k.toLowerCase() === name.toLowerCase());
      if (!hit) throw new DOMException("x", "NotFoundError");
      files.delete(hit);
    },
  };
  return { dir, files, aborted };
}

test("safeFileName：Windows で使えない字を _ にし、末尾の点と空白を外す", () => {
  expect(safeFileName('a/b\\c:d*e?f"g<h>i|j.jpg')).toBe("a_b_c_d_e_f_g_h_i_j.jpg");
  expect(safeFileName("名前. . ")).toBe("名前");
  expect(safeFileName("...")).toBe("_");
  expect(safeFileName("a\u0001b")).toBe("a_b");
});

test("uniqueName：保存先にある名前（大文字小文字を問わない）と、この回で使った名前には番号を付ける", async () => {
  const { dir } = fakeDir(["写真_整え済み.JPG", "写真_整え済み (2).jpg"]);
  const taken = new Set<string>();
  expect(await uniqueName(dir, "写真_整え済み.jpg", taken)).toBe("写真_整え済み (3).jpg");
  expect(await uniqueName(dir, "写真_整え済み.jpg", taken)).toBe("写真_整え済み (4).jpg");
  expect(await uniqueName(dir, "README", taken)).toBe("README");
  expect(await uniqueName(dir, "README", taken)).toBe("README (2)");
});

test("tidyAll：整えていないファイルだけを整え、整えたもの・読めないものには触れない", async () => {
  const a = await inspectFile("a.jpg", gps());
  const b = await tidyFile(await inspectFile("b.jpg", gps()), true);
  const bResult = b.result;
  const c = await inspectFile("c.jpg", new TextEncoder().encode("GIF89a\0\0\0\0"));
  const seen: number[] = [];
  expect(await tidyAll([a, b, c], (n) => seen.push(n))).toBe(1);
  expect(seen).toEqual([1]);
  expect(a.result?.ok).toBe(true);
  expect(b.result).toBe(bResult);
  expect(c.result).toBeUndefined();
  expect(tidyable(a)).toBe(false);
});

test("tidyAll：印を外した型は、まとめて整えても残す", async () => {
  const a = await inspectFile("a.jpg", gps());
  a.removeTypes.delete("J1");
  await tidyAll([a]);
  expect(a.result?.counts[0]).toMatchObject({ typeId: "J1", kept: true, after: 1 });
  expect(needsLook(a)).toBe(true);
});

test("saveAll：0 件になったファイルだけを新しい名前で書き、元の名前の上書きはしない", async () => {
  const ok = await tidyFile(await inspectFile("写真.jpg", gps()), true);
  const same = await tidyFile(await inspectFile("写真.jpg", gps()), true);
  const notTidied = await inspectFile("未.jpg", gps());
  const renamed = await tidyFile(await inspectFile("元.jpg", gps()), true);
  renamed.saveName = "元.jpg"; // 元と同じ名前にしても、保存先にある元のファイルは上書きしない
  const bad = await inspectFile("壊.jpg", new TextEncoder().encode("GIF89a\0\0\0\0"));
  const { dir, files } = fakeDir(["元.jpg"]);
  const out = await saveAll([ok, same, notTidied, renamed, bad], dir);
  expect(out).toEqual([
    { name: "写真.jpg", savedAs: "写真_整え済み.jpg" },
    { name: "写真.jpg", savedAs: "写真_整え済み (2).jpg" },
    { name: "未.jpg", skipped: "notTidied" },
    { name: "元.jpg", savedAs: "元 (2).jpg" },
  ]);
  expect(files.get("元.jpg")).toEqual(new Uint8Array([1]));
  expect(same.savedAs).toBe("写真_整え済み (2).jpg"); // 記録に、実際に保存した名前を出すため
  expect(notTidied.savedAs).toBeUndefined();
  expect(files.get("写真_整え済み.jpg")).toEqual(ok.result!.bytes);
});

test("saveAll：読み直しで残ったファイルは保存せず、書けなかったファイルは書きかけを残さずに続ける", async () => {
  const left = await tidyFile(await inspectFile("残.jpg", gps()), true);
  left.result!.ok = false;
  const fail = await tidyFile(await inspectFile("失.jpg", gps()), true);
  const ok = await tidyFile(await inspectFile("良.jpg", gps()), true);
  const { dir, aborted, files } = fakeDir([], "失_整え済み.jpg");
  const out = await saveAll([left, fail, ok], dir);
  // 書けなかったファイルは、空のファイルも残さない（レビューで見つけた。create の時点で空のファイルができるため）
  expect([...files.keys()]).toEqual(["良_整え済み.jpg"]);
  expect(out).toEqual([
    { name: "残.jpg", skipped: "notOk" },
    { name: "失.jpg", skipped: "failed" },
    { name: "良.jpg", savedAs: "良_整え済み.jpg" },
  ]);
  expect(aborted).toEqual(["失_整え済み.jpg"]);
  expect(savable(left)).toBe(false);
});

test("saveAll：保存の名前の使えない字は _ にする", async () => {
  const s = await tidyFile(await inspectFile("a.jpg", gps()), true);
  s.saveName = "公開用:写真?.jpg";
  const { dir } = fakeDir();
  expect((await saveAll([s], dir))[0]).toEqual({ name: "a.jpg", savedAs: "公開用_写真_.jpg" });
});

test("saveAll：整える所が無いファイル（確認だけ・見つからない）は「まだ整えていない」ではなく「整える所が無い」（VM で見つけた）", async () => {
  const csv = await inspectFile("名簿.csv", new TextEncoder().encode("氏名,電話\n架空 太郎,090-0000-0000\n"));
  expect(csv.findings.length).toBeGreaterThan(0);
  expect(tidyable(csv)).toBe(false);
  const plain = await inspectFile("plain.txt", new TextEncoder().encode("a"));
  const notTidied = await inspectFile("未.jpg", gps());
  const { dir } = fakeDir();
  expect(await saveAll([csv, plain, notTidied], dir)).toEqual([
    { name: "名簿.csv", skipped: "nothingToTidy" },
    { name: "plain.txt", skipped: "nothingToTidy" },
    { name: "未.jpg", skipped: "notTidied" },
  ]);
});
