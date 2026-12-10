// SPDX-License-Identifier: AGPL-3.0-only
// dist/ と起動役を、庁内PCに置く形（KeshiwasureChecker/ の中に .bat・server.ps1・version.txt・app/）にまとめる。
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";

const root = new URL("../", import.meta.url);
const out = new URL("local/stage/KeshiwasureChecker/", root);
if (!existsSync(new URL("dist/index.html", root))) throw new Error("dist/ がありません。先に npm run build をしてください。");
const { version } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(new URL("dist/", root), new URL("app/", out), { recursive: true });
for (const f of ["KeshiwasureChecker.bat", "server.ps1"]) cpSync(new URL(`launcher/${f}`, root), new URL(f, out));
cpSync(new URL("LICENSE", root), new URL("LICENSE.txt", out));
cpSync(new URL("docs/licenses.md", root), new URL("THIRD-PARTY-LICENSES.md", out));
// MIT の部品は、著作権の表示とライセンスの文を一緒に配る
mkdirSync(new URL("licenses/", out), { recursive: true });
for (const [pkg, file] of [["pdf-lib", "pdf-lib"], ["fflate", "fflate"], ["@noble/hashes", "noble-hashes"]]) {
  const md = new URL(`node_modules/${pkg}/LICENSE.md`, root);
  cpSync(existsSync(md) ? md : new URL(`node_modules/${pkg}/LICENSE`, root), new URL(`licenses/${file}.txt`, out));
}
writeFileSync(new URL("version.txt", out), `${version}\r\n`);
// 庁内PC での試し方（番号付き）。メモ帳で読めるように BOM 付き UTF-8・CRLF にする
const steps = readFileSync(new URL("docs/pc-test.md", root), "utf8").replace(/\r?\n/g, "\r\n");
writeFileSync(new URL("試し方.txt", out), "\ufeff" + steps);
console.log(`staged ${version} -> local/stage/KeshiwasureChecker/`);
