// SPDX-License-Identifier: AGPL-3.0-only
// 配る形を作る：local/stage/KeshiwasureChecker/（npm run stage で作り、見本を足したもの）を ZIP にし、base64 のテキストと restore.bat・README.md を pc/ に書く。
// pc/ は git に入れ、庁内PC では GitHub の Raw の画面からメモ帳に写す（pc/README.md）。
// 使い方：npm run pack（ビルド・まとめ・見本・この処理を続けて行う）
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync, type Zippable } from "fflate";
import { partName, pcReadme, restoreBat, splitParts, toBase64Lines } from "./pack-lib.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const stage = join(root, "local", "stage", "KeshiwasureChecker");
if (!existsSync(join(stage, "version.txt"))) throw new Error("local/stage/KeshiwasureChecker がありません。先に npm run stage をしてください。");
const version = readFileSync(join(stage, "version.txt"), "utf8").trim();
if (!/^[0-9A-Za-z.-]+$/.test(version)) throw new Error(`版の形が違います: ${version}`);

function collect(dir: string, into: Zippable) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { const sub: Zippable = {}; into[n] = sub; collect(p, sub); }
    else into[n] = new Uint8Array(readFileSync(p));
  }
}
const tree: Zippable = {};
collect(stage, tree);
const zip = zipSync({ KeshiwasureChecker: tree }, { level: 6 });
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

const out = join(root, "pc");
mkdirSync(out, { recursive: true });
// 前の版の base64 のテキストを消す（名前が変わることがあるため）
for (const n of readdirSync(out)) if (/^KeshiwasureChecker\.b64(\.\d+)?\.txt$/.test(n)) rmSync(join(out, n));
const parts = splitParts(toBase64Lines(zip));
const files: Array<[string, number]> = [];
parts.forEach((p, i) => { const n = partName(i, parts.length); writeFileSync(join(out, n), p); files.push([n, Buffer.byteLength(p)]); });
const bat = restoreBat(version, parts.length, sha(zip));
writeFileSync(join(out, "restore.bat"), bat);
files.push(["restore.bat", Buffer.byteLength(bat)]);
writeFileSync(join(out, "README.md"), pcReadme(version, files, sha(zip)));
console.log(`packed KeshiwasureChecker-${version}.zip (${zip.length} bytes, SHA-256 ${sha(zip)}) -> pc/ (${parts.length} text file(s) + restore.bat + README.md)`);
