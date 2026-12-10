// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { LINE, partName, pcReadme, restoreBat, splitParts, toBase64Lines } from "../../tools/pack-lib.ts";

const data = Uint8Array.from({ length: 10_000 }, (_, i) => (i * 37) % 256);

test("base64：1 行 64 字・CRLF で、つないで戻すと元と同じ", () => {
  const t = toBase64Lines(data);
  const lines = t.split("\r\n");
  expect(lines.at(-1)).toBe("");
  expect(lines.slice(0, -2).every((l) => l.length === LINE)).toBe(true);
  expect(t).not.toMatch(/[^\r]\n/);
  expect(new Uint8Array(Buffer.from(t.replace(/\r\n/g, ""), "base64"))).toEqual(data);
});

test("分ける：どれも上限以下で、行の切れ目で分かれ、つなぐと元の文字", () => {
  const t = toBase64Lines(data);
  const limit = 1000;
  const parts = splitParts(t, limit);
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.every((p) => Buffer.byteLength(p) <= limit)).toBe(true);
  expect(parts.slice(0, -1).every((p) => p.endsWith("\r\n"))).toBe(true);
  expect(parts.join("")).toBe(t);
  expect(splitParts("")).toEqual([""]);
});

test("分けたファイルの名前：1 つなら KeshiwasureChecker.b64.txt、2 つ以上なら番号付き（メモ帳でそのまま .txt で保存できる名前）", () => {
  expect(partName(0, 1)).toBe("KeshiwasureChecker.b64.txt");
  expect(partName(0, 2)).toBe("KeshiwasureChecker.b64.1.txt");
  expect(partName(11, 12)).toBe("KeshiwasureChecker.b64.12.txt");
});

const H = "a".repeat(64);
const lines = (bat: string) => bat.split("\r\n");

test("restore.bat：ASCII・CRLF で、全部の部分をつなぎ、SHA-256 を照らし、置いたフォルダに上書きで入れる（版の名前のフォルダを作らない）", () => {
  const bat = restoreBat("0.9.2", 2, H);
  expect(/^[\x20-\x7e\r\n]*$/.test(bat)).toBe(true);
  expect(bat).not.toMatch(/[^\r]\n/);
  expect(bat).toContain('set "NAME=KeshiwasureChecker-0.9.2.zip"');
  expect(bat).toContain(`set "HASH=${H}"`);
  expect(bat).toContain('copy /b "%P1%"+"%P2%" "%NAME%.b64" >nul');
  expect(bat).toContain("[Convert]::FromBase64String");
  expect(bat).toContain('certutil -hashfile "%NAME%" SHA256 | findstr /i /c:"%HASH%"');
  expect(bat).not.toContain("DEST=KeshiwasureChecker-0.9.2");
  // 一度、作業用のフォルダに展開してから、bat のあるフォルダ（%~dp0）へ写す
  expect(bat).toContain('set "WORK=KeshiwasureChecker-update"');
  expect(bat).toMatch(/Expand-Archive -LiteralPath \$env:KWC_ZIP -DestinationPath \$env:KWC_WORK/);
  expect(bat).toContain("Copy-Item -LiteralPath $_.FullName -Destination $env:KWC_HERE -Recurse -Force");
  // 終わったら ZIP と作業用のフォルダを消し、アプリのフォルダを開く（確かめの道具からは KWC_NO_OPEN で止める）
  const l = lines(bat);
  const ok = l.indexOf("echo OK: updated.");
  expect(ok).toBeGreaterThan(-1);
  expect(l.slice(0, ok)).toContain('if exist "%NAME%" del "%NAME%"');
  expect(l.slice(0, ok)).toContain('if exist "%WORK%" rmdir /s /q "%WORK%"');
  expect(bat).toContain('if not defined KWC_NO_OPEN start "" explorer "%~dp0"');
});

test("restore.bat：前の版のフォルダ（app・見本など ZIP にあるフォルダ）は丸ごと入れ替え、古い部品を残さない", () => {
  const bat = restoreBat("0.9.2", 1, H);
  expect(bat).toContain("Get-ChildItem -LiteralPath $new -Directory");
  expect(bat).toContain("Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction Stop");
  const l = lines(bat);
  expect(l.findIndex((x) => x.includes("Remove-Item -LiteralPath $t"))).toBeGreaterThan(l.findIndex((x) => x.startsWith("certutil -hashfile")));
});

test("restore.bat：アプリのフォルダでも、持ち込みのファイルだけのフォルダでもなければ、何も書かずに止める", () => {
  const l = lines(restoreBat("0.9.2", 1, H));
  const guard = l.findIndex((x) => x.includes("KeshiwasureChecker.bat") && x.includes("exit 3"));
  expect(guard).toBeGreaterThan(-1);
  expect(guard).toBeLessThan(l.findIndex((x) => x.startsWith("copy /b")));
  // 持ち込みのファイル（restore.bat・.b64 のテキスト・前の形の KeshiwasureChecker-<版> のフォルダや ZIP）は在ってよい
  expect(l[guard]).toContain("^(restore\\.bat|KeshiwasureChecker\\.b64.*|KeshiwasureChecker-.*|desktop\\.ini)$");
  expect(l[guard + 1]).toBe("if %errorlevel% equ 3 goto notempty");
  expect(l).toContain(":notempty");
});

test("restore.bat：版と SHA-256 の形が違えば作らない（.bat に字を差し込ませない）", () => {
  expect(() => restoreBat('1" & del x', 1, H)).toThrow();
  expect(() => restoreBat("1.0.0", 1, "xyz")).toThrow();
});

test("restore.bat：メモ帳で BOM 付きで保存したテキストも戻せる（certutil は BOM で失敗した。VM で確かめた）", () => {
  const bat = restoreBat("1.0.0", 1, H);
  expect(bat).not.toContain("certutil -f -decode");
  // ReadAllText は BOM を読み飛ばす。空白・改行・途中の BOM だけを除き、base64 に無い字は FromBase64String が失敗にする
  expect(bat).toContain("[IO.File]::ReadAllText($env:KWC_B64)");
  expect(bat).toContain("-replace '[\\s\\uFEFF]',''");
});

test("restore.bat：戻す処理と certutil の失敗（負の終了コード）も拾い、消すのは在るときだけ（VM で 1 字壊したときに見つけた）", () => {
  const bat = lines(restoreBat("1.0.0", 2, H));
  // certutil は失敗すると負の数を返す。「if errorlevel 1」は 1 以上だけなので拾えない
  const decode = bat.findIndex((l) => l.includes("FromBase64String"));
  expect(bat[decode + 1]).toBe("if %errorlevel% neq 0 goto fail");
  const copy = bat.findIndex((l) => l.startsWith("copy /b"));
  expect(bat[copy + 1]).toBe("if %errorlevel% neq 0 goto fail");
  expect(bat.some((l) => l.includes("errorlevel 1"))).toBe(false);
  // 消す行は、どれも在るかを確かめてから（無いときに「Could Not Find」を出さない）
  for (const l of bat.filter((x) => /^(if exist .* )?del /.test(x))) expect(l).toMatch(/^if exist "%NAME%(\.b64)?" del "%NAME%(\.b64)?"$/);
  // 戻せなかったときは、書きかけの ZIP も残さない
  const fail = bat.indexOf(":fail");
  expect(bat.slice(fail)).toContain('if exist "%NAME%" del "%NAME%"');
});

test("pc/README.md：版・ZIP の SHA-256・写すファイルの名前と大きさ・試し方への道を書く", () => {
  const md = pcReadme("0.9.2", [["KeshiwasureChecker.b64.txt", 4_000_000], ["restore.bat", 3_000]], H);
  expect(md).toContain("0.9.2");
  expect(md).toContain(H);
  expect(md).toContain("[KeshiwasureChecker.b64.txt](KeshiwasureChecker.b64.txt)");
  expect(md).toContain("[restore.bat](restore.bat)");
  expect(md).toContain("3.8 MB");
  expect(md).toContain("../docs/pc-test.md");
  // 更新のしかた：アプリのフォルダに置いて上書きする
  expect(md).toContain("上書き");
  expect(md).toContain("KeshiwasureChecker.bat");
});
