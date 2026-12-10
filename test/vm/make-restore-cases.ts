// SPDX-License-Identifier: AGPL-3.0-only
// restore.bat を VM で確かめるための場合を、npm run pack の結果（pc/）から作る（local/vm-restore/ に書く。git には入れない）。
// メモ帳に写したときに起こりうる形も作る。
//   one      … そのまま（1 つ）
//   two      … 同じ ZIP を 2 つに分けたもの
//   nonl     … 2 つに分け、1 つ目の最後の改行が無いもの（Raw の画面で全部を選んだときに落ちることがある）
//   lf       … 改行が LF だけのもの（base64 と restore.bat の両方）
//   bom      … 2 つに分け、どちらの頭にも BOM があるもの（メモ帳で「UTF-8 (BOM 付き)」で保存したとき）
//   txttxt   … メモ帳が .txt を足した名前（KeshiwasureChecker.b64.txt.txt）
//   bare     … .txt の無い名前（KeshiwasureChecker.b64）
//   bad      … 2 つに分け、2 つ目の 1 字を別の base64 の字に変えたもの
//   badchar  … 1 字を base64 に無い字に変えたもの
//   missing  … 2 つに分け、2 つ目を置かないもの
//   update   … アプリのフォルダ（前の版の KeshiwasureChecker.bat・version.txt・app の古い部品・自分で置いたファイル）に置いたもの
//   migrate  … 0.9.6 までの形（KeshiwasureChecker-<版>\KeshiwasureChecker と前の ZIP）があるフォルダに置いたもの
//   notempty … アプリのフォルダでない、ほかのファイルがあるフォルダに置いたもの
// 使い方：npm run pack のあとに node test/vm/make-restore-cases.ts
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { partName, restoreBat, splitParts } from "../../tools/pack-lib.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const pc = join(root, "pc");
const bat1 = readFileSync(join(pc, "restore.bat"), "utf8");
const version = /set "NAME=KeshiwasureChecker-([^"]+)\.zip"/.exec(bat1)![1]!;
const lines = readFileSync(join(pc, partName(0, 1)), "utf8");
const sha = createHash("sha256").update(Buffer.from(lines, "base64")).digest("hex");
if (!bat1.includes(sha)) throw new Error("pc/ is not a single part made by npm run pack");
const out = join(root, "local", "vm-restore");
rmSync(out, { recursive: true, force: true });

function write(name: string, texts: string[], o: { keep?: number; names?: string[]; bat?: string; files?: Record<string, string> } = {}) {
  const dir = join(out, name);
  mkdirSync(dir, { recursive: true });
  texts.slice(0, o.keep ?? texts.length).forEach((t, i) => writeFileSync(join(dir, o.names?.[i] ?? partName(i, texts.length)), t));
  writeFileSync(join(dir, "restore.bat"), o.bat ?? restoreBat(version, texts.length, sha));
  for (const [rel, text] of Object.entries(o.files ?? {})) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
}
/** at の字を別の字に変える（改行は避ける） */
function swap(text: string, at: number, to: (c: string) => string): string {
  let i = at;
  while (text[i] === "\r" || text[i] === "\n") i++;
  return text.slice(0, i) + to(text[i]!) + text.slice(i + 1);
}
const lf = (t: string) => t.replace(/\r\n/g, "\n");

const two = splitParts(lines, Math.ceil(lines.length / 2) + 66);
if (two.length !== 2) throw new Error(`expected 2 parts, got ${two.length}`);
write("one", [lines]);
write("two", two);
write("nonl", [two[0]!.replace(/\r\n$/, ""), two[1]!]);
write("lf", [lf(lines)], { bat: lf(bat1) });
write("bom", two.map((t) => "\ufeff" + t));
write("txttxt", [lines], { names: ["KeshiwasureChecker.b64.txt.txt"] });
write("bare", [lines], { names: ["KeshiwasureChecker.b64"] });
write("bad", [two[0]!, swap(two[1]!, 1000, (c) => (c === "A" ? "B" : "A"))]);
write("badchar", [swap(lines, 1000, () => "!")]);
write("missing", two, { keep: 1 });
write("update", [lines], { files: { "KeshiwasureChecker.bat": "@echo old\r\n", "version.txt": "0.0.1\r\n", "app/assets/stale-old.js": "old", "見本/古い見本.txt": "old", "自分のメモ.txt": "mine" } });
write("migrate", [lines], { files: { "KeshiwasureChecker-0.9.6/KeshiwasureChecker/KeshiwasureChecker.bat": "@echo old\r\n", "KeshiwasureChecker-0.9.6.zip": "old" } });
write("notempty", [lines], { files: { "ほかの書類.txt": "other" } });
// 展開したあとに在るはずのファイル（local/stage の中身。日本語の名前が化けないかも見る）
const stage = join(root, "local", "stage", "KeshiwasureChecker");
const list = (dir: string, rel: string): string[] => readdirSync(dir).flatMap((n) => statSync(join(dir, n)).isDirectory() ? list(join(dir, n), `${rel}${n}\\`) : [`${rel}${n}`]);
writeFileSync(join(out, "expected.txt"), list(stage, "").join("\r\n") + "\r\n");
console.log(`restore cases for ${version} (SHA-256 ${sha}) -> local/vm-restore/`);
