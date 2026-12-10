// SPDX-License-Identifier: AGPL-3.0-only
// 配布の形（設計 §9）：まとめたフォルダの ZIP を base64 の文字にし、90MB 以下に分ける。
// 庁内PC では、付けた restore.bat が分けた文字をつなぎ、Windows の certutil で ZIP に戻して SHA-256 を照らす。

/** 1 つの分けたファイルの上限（設計 §9。90MB） */
export const PART_LIMIT = 90 * 1024 * 1024;
/** certutil -encode と同じ 1 行 64 字・CRLF にする（certutil -decode がそのまま読めるため） */
export const LINE = 64;

export function toBase64Lines(data: Uint8Array): string {
  const b64 = Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64");
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += LINE) lines.push(b64.slice(i, i + LINE));
  return lines.join("\r\n") + "\r\n";
}

/** 行の切れ目で分ける（つないだときに行が壊れないため）。どれも limit バイト以下 */
export function splitParts(text: string, limit = PART_LIMIT): string[] {
  const lineBytes = LINE + 2;
  if (limit < lineBytes) throw new Error("limit too small");
  const per = Math.floor(limit / lineBytes) * lineBytes;
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += per) parts.push(text.slice(i, i + per));
  return parts.length ? parts : [""];
}

/** 分けた文字のファイルの名前。メモ帳がそのまま .txt で保存できる名前にする */
export const partName = (i: number, count: number) => (count === 1 ? "KeshiwasureChecker.b64.txt" : `KeshiwasureChecker.b64.${i + 1}.txt`);

/**
 * 庁内PC で戻すための .bat（ASCII・CRLF。cmd の文字化けを避けるため英語だけにする）。
 * 分けた文字をつなぎ、PowerShell で ZIP に戻して certutil で SHA-256 を照らし、この .bat のあるフォルダに上書きで入れる。
 * アプリのフォルダ（KeshiwasureChecker.bat がある）に置けば更新、空のフォルダに置けば新しく入れる形になる。
 * ZIP の中の KeshiwasureChecker フォルダを一度作業用のフォルダに展開し、ZIP にあるフォルダ（app・見本など）は丸ごと入れ替える（古い部品を残さない）。
 * 設定は %LOCALAPPDATA% にあるので、上書きしても消えない。
 */
export function restoreBat(version: string, partCount: number, sha256: string): string {
  if (!/^[0-9A-Za-z.-]+$/.test(version)) throw new Error("bad version");
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("bad sha256");
  const vars = Array.from({ length: partCount }, (_, i) => `P${i + 1}`);
  const find = vars.flatMap((v, i) => {
    const name = partName(i, partCount);
    const bare = name.replace(/\.txt$/, "");
    // メモ帳が .txt を足した名前（.b64.txt.txt）や、.txt を付けずに保存した名前でも見つける
    return [`set "${v}=${name}"`, `if not exist "%${v}%" if exist "%${v}%.txt" set "${v}=%${v}%.txt"`, `if not exist "%${v}%" if exist "${bare}" set "${v}=${bare}"`, `if not exist "%${v}%" goto missing`];
  });
  // アプリのフォルダでも、持ち込みのファイルだけのフォルダでもなければ止める（ドキュメントの直下などに部品をばらまかない）
  const guard = "powershell -NoProfile -ExecutionPolicy Bypass -Command \"$d = $env:KWC_HERE; if (Test-Path -LiteralPath (Join-Path $d 'KeshiwasureChecker.bat')) { exit 0 }; $o = @(Get-ChildItem -LiteralPath $d | Where-Object { $_.Name -notmatch '^(restore\\.bat|KeshiwasureChecker\\.b64.*|KeshiwasureChecker-.*|desktop\\.ini)$' }); if ($o.Count -gt 0) { exit 3 }; exit 0\"";
  // ZIP にあるフォルダは丸ごと入れ替え、そのあと全部を写す
  const install = "powershell -NoProfile -ExecutionPolicy Bypass -Command \"try { $new = Join-Path $env:KWC_WORK 'KeshiwasureChecker'; if (-not (Test-Path -LiteralPath (Join-Path $new 'KeshiwasureChecker.bat'))) { exit 1 }; Get-ChildItem -LiteralPath $new -Directory | ForEach-Object { $t = Join-Path $env:KWC_HERE $_.Name; if (Test-Path -LiteralPath $t) { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction Stop } }; Get-ChildItem -LiteralPath $new | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $env:KWC_HERE -Recurse -Force -ErrorAction Stop } } catch { exit 1 }\"";
  const lines = [
    "@echo off",
    "REM SPDX-License-Identifier: AGPL-3.0-only",
    `REM Restore KeshiwasureChecker ${version} from ${partCount} base64 text file(s), check its SHA-256 and install it into this folder (overwrite).`,
    "setlocal",
    'cd /d "%~dp0"',
    `set "NAME=KeshiwasureChecker-${version}.zip"`,
    'set "WORK=KeshiwasureChecker-update"',
    `set "HASH=${sha256}"`,
    `echo KeshiwasureChecker ${version}`,
    'if exist "version.txt" (set /p OLDVER=<"version.txt") else set "OLDVER=none"',
    "echo Installed now: %OLDVER%",
    ...find,
    'set "KWC_HERE=%~dp0."',
    guard,
    "if %errorlevel% equ 3 goto notempty",
    'if exist "%NAME%.b64" del "%NAME%.b64"',
    `copy /b ${vars.map((v) => `"%${v}%"`).join("+")} "%NAME%.b64" >nul`,
    "if %errorlevel% neq 0 goto fail",
    // certutil -decode はメモ帳で BOM 付きで保存したテキストを戻せない（VM で確かめた）。
    // ReadAllText は頭の BOM を読み飛ばす。つないだ途中の BOM・空白・改行を除き、base64 に無い字は FromBase64String が失敗にする
    'set "KWC_B64=%~dp0%NAME%.b64"',
    'set "KWC_OUT=%~dp0%NAME%"',
    "powershell -NoProfile -ExecutionPolicy Bypass -Command \"try { $t = [IO.File]::ReadAllText($env:KWC_B64) -replace '[\\s\\uFEFF]',''; [IO.File]::WriteAllBytes($env:KWC_OUT, [Convert]::FromBase64String($t)) } catch { exit 1 }\"",
    "if %errorlevel% neq 0 goto fail",
    'if exist "%NAME%.b64" del "%NAME%.b64"',
    'certutil -hashfile "%NAME%" SHA256 | findstr /i /c:"%HASH%" >nul',
    "if %errorlevel% neq 0 goto badhash",
    'if exist "%WORK%" rmdir /s /q "%WORK%"',
    'set "KWC_ZIP=%~dp0%NAME%"',
    'set "KWC_WORK=%~dp0%WORK%"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Expand-Archive -LiteralPath $env:KWC_ZIP -DestinationPath $env:KWC_WORK -ErrorAction Stop } catch { exit 1 }"',
    "if %errorlevel% neq 0 goto unzipfail",
    install,
    "if %errorlevel% neq 0 goto installfail",
    'if exist "%WORK%" rmdir /s /q "%WORK%"',
    'if exist "%NAME%" del "%NAME%"',
    "echo OK: updated.",
    `echo Now installed: ${version} (was %OLDVER%)`,
    "echo SHA-256: %HASH%",
    "echo Next: open KeshiwasureChecker.bat in this folder. Your settings are kept.",
    'if not defined KWC_NO_OPEN start "" explorer "%~dp0"',
    "pause",
    "exit /b 0",
    ":missing",
    "echo ERROR: a .b64 text file is missing. Put it in this folder with its name as written on GitHub, and run again.",
    "pause",
    "exit /b 1",
    ":notempty",
    "echo ERROR: this folder has other files. Put restore.bat and the .b64 text in the app folder (where KeshiwasureChecker.bat is) or in an empty folder, and run again.",
    "pause",
    "exit /b 1",
    ":badhash",
    'if exist "%NAME%" del "%NAME%"',
    "echo ERROR: SHA-256 does not match. Copy the .b64 text again (select all on the Raw page).",
    "pause",
    "exit /b 1",
    ":unzipfail",
    'if exist "%WORK%" rmdir /s /q "%WORK%"',
    "echo ERROR: could not extract the zip. Right-click %NAME%, choose Extract All.",
    "pause",
    "exit /b 1",
    ":installfail",
    "echo ERROR: could not copy the new files. Close KeshiwasureChecker (the black window) and run restore.bat again.",
    "pause",
    "exit /b 1",
    ":fail",
    'if exist "%NAME%.b64" del "%NAME%.b64"',
    'if exist "%NAME%" del "%NAME%"',
    "echo ERROR: could not restore the zip. Copy the .b64 text again.",
    "pause",
    "exit /b 1",
  ];
  return lines.join("\r\n") + "\r\n";
}

const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

/** GitHub の pc/README.md：庁内PC へ写すファイルと、写し方・戻し方 */
export function pcReadme(version: string, files: Array<[name: string, bytes: number]>, sha256: string): string {
  const rows = files.map(([n, b], i) => `| ${i + 1} | [${n}](${n}) | ${size(b)} | \`${n}\` |`);
  return `# 庁内PC への持ち込み（版 ${version}）

GitHub から **${files.length} つのテキスト** をメモ帳に写すだけで、庁内PC にアプリと架空の見本を持ち込めます。

## 写すファイル

| # | ファイル | 大きさ | 保存する名前 |
|---|---|---|---|
${rows.join("\n")}

## 手順

1. **フォルダを決める**：はじめては、ドキュメントの中に新しいフォルダを作ります（例：\`消し忘れチェッカー\`）。デスクトップには作れません。
   **更新のとき**は、黒い窓を閉じてから、アプリのフォルダ（\`KeshiwasureChecker.bat\` のあるフォルダ）を使います。
2. **1 つ目を写す**：上の表の 1 を開き、右上の **Raw** を押します。Ctrl+A → Ctrl+C で全部をコピーし、メモ帳に Ctrl+V で貼り付けます。
   「名前を付けて保存」で、1 のフォルダに \`${files[0]![0]}\` という名前で保存します（前のものがあれば上書きします）。
3. **2 つ目を写す**：同じように restore.bat を写します。保存のとき **「ファイルの種類」を「すべてのファイル (*.*)」** にして、\`restore.bat\` という名前で保存します。
4. **戻す**：\`restore.bat\` をダブルクリックします。黒い窓に \`OK: updated.\` と出て、そのフォルダが開けば成功です。
   アプリはそのフォルダに**上書き**で入ります（版の名前のフォルダは作りません）。設定はそのまま残ります。
5. **起動する**：そのフォルダの \`KeshiwasureChecker.bat\` をダブルクリックします。黒い窓と Edge の画面が開きます（黒い窓は閉じないでください）。
6. **試す**：同じフォルダの \`試し方.txt\` に沿って試します（[docs/pc-test.md](../docs/pc-test.md) と同じ内容です）。見本のファイルは \`見本\` フォルダにあります。

0.9.6 までの形（\`KeshiwasureChecker-<版>\\KeshiwasureChecker\` に展開した形）から移るときは、前に \`restore.bat\` を置いたフォルダで上の 2〜4 をすると、そのフォルダがアプリのフォルダになります。古い \`KeshiwasureChecker-<版>\` のフォルダは消してかまいません。

## うまくいかないとき

| 黒い窓に出た文 | すること |
|---|---|
| \`ERROR: a .b64 text file is missing.\` | 1 つ目のファイルが同じフォルダに無いか、名前が違います。名前を \`${files[0]![0]}\` にします |
| \`ERROR: SHA-256 does not match.\` \`ERROR: could not restore the zip.\` | 写す途中で欠けました。Raw の画面で Ctrl+A からやり直し、上書き保存します |
| \`ERROR: this folder has other files.\` | アプリのフォルダでも空のフォルダでもありません。アプリのフォルダか、空のフォルダに置き直します |
| \`ERROR: could not copy the new files.\` | アプリが動いています。黒い窓を閉じてから、もう一度ダブルクリックします |
| \`ERROR: could not extract the zip.\` | できた ZIP を右クリック →「すべて展開」で展開します |
| 黒い窓がすぐ閉じる・文字化けする | restore.bat を「すべてのファイル」で保存したかを確かめます |

## 確かめの値

- 版：${version}
- ZIP の SHA-256：\`${sha256}\`（黒い窓に出る値と同じです）

この README・base64 のテキスト・restore.bat は \`npm run pack\` が作ります（手で直さないでください）。
`;
}
