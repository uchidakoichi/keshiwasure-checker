# SPDX-License-Identifier: AGPL-3.0-only
# End-to-end check of the whole flow on Windows + Edge with the real launcher (.bat and its black window).
# Run it on the signed-in desktop (vmrun.sh), because it opens Excel and takes screenshots.
#   powershell -File e2e-flow.ps1 -Package <KeshiwasureChecker folder> -Samples <folder> -Files <names joined by ~, \u escapes>
#     -Out <folder for the results: screenshots, record.csv, print-*.pdf, flow.json>
# Steps (docs/deploy.md "庁内PCで試すこと"):
#   1 start the .bat (black window); start it again and check it only opens the running one
#   2 About: the environment table
#   6 font size: normal / large / xlarge (font size in px and screenshots), Edge zoom 125% / 150% (screenshots)
#   3,4 put the files, tidy them all, save them all twice into one folder (the second time gets " (2)")
#   5 record: CSV (opened in Excel: columns, Japanese, no formulas) and print to PDF (A4 portrait, each font size)
#   6 settings: add a word, save, exit, start again, the word and the font size are still there
#   7 exit with a tidied file not saved: the confirm appears; "exit without saving" closes the black window
#   9 requests: nothing other than this app's own address
#   -NoExcel: do not open the CSV in Excel (where Excel cannot run; check it by hand on the office PC)
#   -Scale 1.25 / 1.5: start Edge as on a screen with the Windows display scale 125% / 150% (--force-device-scale-factor)
# The settings folder (%LOCALAPPDATA%\KeshiwasureChecker) is moved away during the check and put back at the end.
param([Parameter(Mandatory = $true)][string]$Package, [Parameter(Mandatory = $true)][string]$Samples, [Parameter(Mandatory = $true)][string]$Files,
  [Parameter(Mandatory = $true)][string]$Out, [string]$ExitSample = 'all.jpg', [double]$Scale = 0, [switch]$NoExcel)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$work = Join-Path $env:TEMP ('kwc-flow-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work, $Out | Out-Null
Get-ChildItem $Out | Remove-Item -Recurse -Force
Copy-Item -Recurse $Package (Join-Path $work 'KeshiwasureChecker')
$bat = Join-Path $work 'KeshiwasureChecker\KeshiwasureChecker.bat'
$in = Join-Path $work 'in'; New-Item -ItemType Directory -Path $in | Out-Null
$names = @([regex]::Unescape($Files) -split '~')
$paths = @()
foreach ($n in $names) {
  # a name may be "<sample>=<new name>" to give the sample another name
  $src = $n; $dst = $n
  $eq = $n.IndexOf('>'); if ($eq -gt 0) { $src = $n.Substring(0, $eq); $dst = $n.Substring($eq + 1) }
  Copy-Item -LiteralPath (Join-Path $Samples $src) -Destination (Join-Path $in $dst); $paths += (Join-Path $in $dst)
}
$exitFile = Join-Path $in ('exit-check' + [IO.Path]::GetExtension($ExitSample)); Copy-Item (Join-Path $Samples $ExitSample) $exitFile
$data = Join-Path $env:LOCALAPPDATA 'KeshiwasureChecker'
$backup = $data + '.e2e-backup'
if (Test-Path $backup) { throw "backup folder exists: $backup" }
if (Test-Path $data) { Move-Item $data $backup }
$dbg = 9335
$edgeExe = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$started = Get-Date
$report = [ordered]@{}
$fail = New-Object Collections.Generic.List[string]
function Check([string]$what, [bool]$ok, $detail) {
  $report[$what] = [ordered]@{ ok = $ok; detail = $detail }
  Write-Output ('{0} {1}' -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $what)
  if (-not $ok) { $fail.Add($what) }
}
function Shot([string]$name) {
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
  $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $Out "$name.png"), [Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
}
# the server may be writing the file: then read it again on the next try
function Read-Settings([string]$p) { try { if (Test-Path $p) { return [IO.File]::ReadAllText($p, [Text.Encoding]::UTF8) } } catch [IO.IOException] { }; return '' }
function Find-Port { for ($p = 48080; $p -lt 48090; $p++) { try { $r = Invoke-RestMethod -TimeoutSec 2 -Headers @{ 'X-KWC' = '1' } "http://localhost:$p/api/ping"; if ($r.app -eq 'KeshiwasureChecker') { return $p } } catch { } }; return 0 }
function Start-Launcher { Start-Process cmd.exe -PassThru -ArgumentList "/c `"$bat`"" }
function Wait-Port { for ($i = 0; $i -lt 60; $i++) { $p = Find-Port; if ($p) { return $p }; Start-Sleep -Milliseconds 500 }; return 0 }

# --- DevTools protocol ---
$script:id = 1
function Send-Cdp([string]$method, $params) {
  $myId = $script:id++
  $msg = @{ id = $myId; method = $method; params = $params } | ConvertTo-Json -Depth 10 -Compress
  $buf = [Text.Encoding]::UTF8.GetBytes($msg)
  $script:ws.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $buf)), 'Text', $true, [Threading.CancellationToken]::None).Wait()
  while ($true) {
    $ms = New-Object IO.MemoryStream
    do {
      $chunk = New-Object byte[] 1048576
      $r = $script:ws.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(, $chunk)), [Threading.CancellationToken]::None).Result
      $ms.Write($chunk, 0, $r.Count)
    } while (-not $r.EndOfMessage)
    $o = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
    if ($o.id -eq $myId) { return $o.result }
  }
}
function Eval([string]$expr) {
  $r = Send-Cdp 'Runtime.evaluate' @{ expression = $expr; returnByValue = $true; awaitPromise = $true }
  if ($r.exceptionDetails) { throw ('page error: ' + $r.exceptionDetails.exception.description) }
  $r.result.value
}
function Wait-For([string]$expr, [int]$sec = 60) { for ($i = 0; $i -lt $sec * 4; $i++) { if ((Eval $expr) -eq $true) { return $true }; Start-Sleep -Milliseconds 250 }; return $false }
function Connect-Page([int]$port) {
  $t = $null
  for ($i = 0; $i -lt 40 -and -not $t; $i++) {
    Start-Sleep -Milliseconds 500
    try { $t = (Invoke-RestMethod "http://127.0.0.1:$dbg/json") | Where-Object { $_.type -eq 'page' } | Select-Object -First 1 } catch { }
  }
  if (-not $t) { throw 'Edge page not found' }
  if ($script:ws) { $script:ws.Dispose() }
  $script:ws = New-Object Net.WebSockets.ClientWebSocket
  $script:ws.Options.KeepAliveInterval = [TimeSpan]::Zero
  $script:ws.ConnectAsync([Uri]$t.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
  $null = Send-Cdp 'Page.enable' @{}
  $null = Send-Cdp 'Page.navigate' @{ url = "http://localhost:$port/" }
  if (-not (Wait-For "document.querySelector('#pick') !== null && document.querySelector('#set-words').value.length > 0" 30)) { throw 'app page did not open' }
}
$js = @'
window.__kwc = {
  btn: (t) => [...document.querySelectorAll('button')].find((b) => b.textContent === t && b.offsetParent !== null),
  click: (t) => { const b = window.__kwc.btn(t); if (!b || b.disabled) return false; b.click(); return true; },
  text: (s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, ' ').trim()),
  b64: (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); },
};
true
'@
$T = @{
  about = 'このアプリについて（説明書・環境チェック）'
  back = '一覧に戻る'
  exit = '終了'; exitYes = '保存せずに終了'; exitNo = '戻る'
  exitDone = '終了しました'
  tidyAll = 'まとめて整える'; saveAll = '整えたファイルをまとめて保存'
  tidyOne = '整える'
  record = '確認の記録を作る'; csv = 'CSV で保存'
  setSave = '設定を保存'
  word = '架空の禁止語'
  dept = '架空課'; checker = '架空 太郎'; dest = 'ホームページ'
}
$cmd1 = $null; $cmd3 = $null; $edge = $null
try {
  # 1 start, and start again
  $cmd1 = Start-Launcher
  $port = Wait-Port
  Start-Sleep -Seconds 2
  Shot '01-started'
  Check 'start: the black window runs the server' (($port -gt 0) -and -not $cmd1.HasExited) @{ port = $port }
  $cmd2 = Start-Launcher
  $second = $cmd2.WaitForExit(20000)
  $servers = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*server.ps1*' -and $_.CommandLine -like "*$work*" }).Count
  Check 'start again: the second .bat ends and opens the running one' ($second -and ($servers -eq 1) -and ((Find-Port) -eq $port)) @{ secondEnded = $second; servers = $servers }

  $edge = Start-Process $edgeExe -PassThru -ArgumentList "--remote-debugging-port=$dbg --user-data-dir=`"$work\edge`" --no-first-run --window-size=1280,900 $(if ($Scale -gt 0) { "--force-device-scale-factor=$Scale" }) about:blank"
  Connect-Page $port
  $null = Eval $js
  $ua = Eval 'navigator.userAgent'
  $report['userAgent'] = $ua
  Write-Output "EDGE $ua"

  # 2 About: the environment table
  $null = Eval "__kwc.click('$($T.about)')"
  $null = Wait-For "document.querySelector('table.env tbody') !== null && !document.querySelector('table.env').innerText.includes('読み込んでいます')" 30
  $rows = Eval "[...document.querySelectorAll('table.env tbody tr')].map((r) => ({ item: r.cells[0].innerText, ok: r.cells[1].className === 'env-ok', text: r.cells[1].innerText }))"
  Shot '02-about'
  $report['envTable'] = $rows
  Check 'about: every row of the environment table is OK' (@($rows).Count -eq 7 -and -not (@($rows) | Where-Object { -not $_.ok })) ($rows | ForEach-Object { '{0} {1}' -f $(if ($_.ok) { 'ok' } else { 'NG' }), $_.text.Length })
  $null = Eval "__kwc.click('$($T.back)')"

  # 6 font size
  $fonts = [ordered]@{}
  foreach ($f in @('normal', 'large', 'xlarge')) {
    $null = Eval "(() => { const r = document.querySelector('#set-font-$f'); r.checked = true; r.dispatchEvent(new Event('change')); return true; })()"
    Start-Sleep -Milliseconds 300
    $fonts[$f] = Eval "({ root: parseFloat(getComputedStyle(document.documentElement).fontSize), body: parseFloat(getComputedStyle(document.querySelector('p')).fontSize), overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth })"
    Shot "03-font-$f"
  }
  $report['font'] = $fonts
  Check 'font size: large and xlarge make the text bigger, no sideways scroll' (($fonts.large.root -gt $fonts.normal.root) -and ($fonts.xlarge.root -gt $fonts.large.root) -and -not ($fonts.Values | Where-Object { $_.overflowX })) ($fonts.Values | ForEach-Object { $_.root })
  $null = Eval "(() => { const r = document.querySelector('#set-font-normal'); r.checked = true; r.dispatchEvent(new Event('change')); return true; })()"

  # 3, 4 put the files, tidy them all, save them all twice
  $doc = Send-Cdp 'DOM.getDocument' @{}
  $node = Send-Cdp 'DOM.querySelector' @{ nodeId = $doc.root.nodeId; selector = '#pick' }
  $null = Send-Cdp 'DOM.setFileInputFiles' @{ nodeId = $node.nodeId; files = $paths }
  $null = Wait-For "document.querySelectorAll('.file').length === $($paths.Count) && __kwc.btn('$($T.tidyAll)') !== undefined" 120
  $null = Eval "__kwc.click('$($T.tidyAll)')"
  $tidied = Wait-For "__kwc.btn('$($T.tidyAll)').disabled && !__kwc.btn('$($T.saveAll)').disabled" 180
  $results = Eval "__kwc.text('.file').map((t) => t.slice(0, 300))"
  $report['tidied'] = $results
  Shot '04-tidied'
  Check 'tidy all: done' $tidied @{ files = $paths.Count }
  # The folder picker is replaced by a folder of the browser's own storage (the picker itself needs a person)
  $null = Eval "(async () => { const root = await navigator.storage.getDirectory(); try { await root.removeEntry('kwc-save', { recursive: true }); } catch (e) {} window.__dir = await root.getDirectoryHandle('kwc-save', { create: true }); window.showDirectoryPicker = async () => window.__dir; return true; })()"
  $saved = @()
  foreach ($round in 1, 2) {
    $null = Eval "__kwc.click('$($T.saveAll)')"
    $null = Wait-For "!__kwc.btn('$($T.saveAll)').disabled && document.querySelector('.batch .msg-ok, .batch .msg-warn, .batch .msg-error') !== null" 120
    $saved = Eval "(async () => { const out = []; for await (const [n, h] of window.__dir.entries()) { const f = await h.getFile(); out.push({ name: n, size: f.size }); } return out.sort((a, b) => a.name < b.name ? -1 : 1); })()"
    $report["batchSave$round"] = @{ message = (Eval "__kwc.text('.batch .msg, .batch ul')"); files = $saved }
  }
  Shot '05-saved-twice'
  $savable = @($report.batchSave1.files).Count
  $twos = @($saved | Where-Object { $_.name -match ' \(2\)\.[^.]+$' }).Count
  Check 'save all twice: no file is overwritten, the second ones get " (2)"' (($savable -gt 0) -and (@($saved).Count -eq 2 * $savable) -and ($twos -eq $savable) -and -not ($saved | Where-Object { $_.size -eq 0 })) @{ first = $savable; all = @($saved).Count; withTwo = $twos }

  # 5 record: CSV and Excel
  $null = Eval "__kwc.click('$($T.record)')"
  $null = Wait-For "document.querySelector('#rec-dept') !== null" 10
  $null = Eval "(() => { const set = (id, v) => { const i = document.querySelector(id); i.value = v; i.dispatchEvent(new Event('input')); }; set('#rec-dept', '$($T.dept)'); set('#rec-checker', '$($T.checker)'); set('#rec-destination', '$($T.dest)'); return true; })()"
  $null = Eval "window.showSaveFilePicker = async (o) => { window.__csvName = o && o.suggestedName; return { createWritable: async () => ({ write: async (d) => { const u = d instanceof Uint8Array ? d : new Uint8Array(await new Blob([d]).arrayBuffer()); window.__csv = __kwc.b64(u); }, close: async () => {} }) }; }; true"
  $null = Eval "__kwc.click('$($T.csv)')"
  $null = Wait-For "typeof window.__csv === 'string'" 20
  $csvPath = Join-Path $Out 'record.csv'
  $csvBytes = [Convert]::FromBase64String((Eval 'window.__csv'))
  [IO.File]::WriteAllBytes($csvPath, $csvBytes)
  $csvText = [Text.Encoding]::UTF8.GetString($csvBytes, 3, $csvBytes.Length - 3)
  $csvLines = @($csvText -split "`r`n" | Where-Object { $_ -ne '' })
  $report['csvName'] = Eval 'window.__csvName'
  Check 'record CSV: BOM, CRLF' (($csvBytes[0] -eq 0xEF) -and ($csvBytes[1] -eq 0xBB) -and ($csvBytes[2] -eq 0xBF) -and -not ($csvText -match "[^`r]`n")) @{ lines = $csvLines.Count; bytes = $csvBytes.Length }
  Shot '06-record'

  # Excel: when it cannot start (not installed, still being set up), say so and go on with the rest
  $xl = $null
  if (-not $NoExcel) { try { $xl = New-Object -ComObject Excel.Application } catch { Check 'record CSV in Excel: Excel starts' $false @{ error = $_.Exception.Message } } }
  if ($xl) { try {
    $xl.Visible = $true; $xl.DisplayAlerts = $false
    $wb = $xl.Workbooks.Open($csvPath)
    $sh = $wb.Worksheets.Item(1)
    $used = $sh.UsedRange
    $nr = $used.Rows.Count; $nc = $used.Columns.Count
    $header = @(1..$nc | ForEach-Object { [string]$sh.Cells.Item(1, $_).Text })
    $nameCol = [array]::IndexOf($header, [regex]::Unescape('ファイル名')) + 1
    $fileNames = @(2..$nr | ForEach-Object { [string]$sh.Cells.Item($_, $nameCol).Value2 } | Select-Object -Unique)
    $formulas = 0
    foreach ($r in 1..$nr) { foreach ($c in 1..$nc) { if ($sh.Cells.Item($r, $c).HasFormula) { $formulas++ } } }
    $sh.Columns.AutoFit() | Out-Null
    Start-Sleep -Seconds 2
    Shot '07-excel'
    $want = @($names | ForEach-Object { $i = $_.IndexOf('>'); if ($i -gt 0) { $_.Substring($i + 1) } else { $_ } })
    $missing = @($want | Where-Object { $fileNames -notcontains $_ })
    $report['excel'] = [ordered]@{ version = $xl.Version; rows = $nr; cols = $nc; header = $header; fileNames = $fileNames; formulas = $formulas; csvLines = $csvLines.Count }
    Check 'record CSV in Excel: 15 columns, the rows of the CSV, Japanese names as they are, no formulas' (($nc -eq 15) -and ($nr -eq $csvLines.Count) -and ($missing.Count -eq 0) -and ($formulas -eq 0)) @{ cols = $nc; rows = $nr; missing = $missing; formulas = $formulas }
    $wb.Close($false)
  } finally { $xl.Quit(); [Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null } }

  # 5 print: A4 portrait, each font size (the same CSS as the print preview)
  $pdfs = [ordered]@{}
  foreach ($f in @('normal', 'large', 'xlarge')) {
    $null = Eval "(() => { for (const x of ['normal','large','xlarge']) document.documentElement.classList.toggle('font-' + x, x === '$f'); return true; })()"
    $p = Send-Cdp 'Page.printToPDF' @{ preferCSSPageSize = $true; printBackground = $false }
    $file = Join-Path $Out "print-$f.pdf"
    [IO.File]::WriteAllBytes($file, [Convert]::FromBase64String($p.data))
    $pdfs[$f] = (Get-Item $file).Length
  }
  $report['printPdf'] = $pdfs
  $null = Eval "(() => { for (const x of ['normal','large','xlarge']) document.documentElement.classList.toggle('font-' + x, x === 'normal'); return true; })()"
  # Edge zoom 125% / 150%: screenshots of the record screen
  foreach ($z in 125, 150) {
    $null = Eval "document.body.style.zoom = '$z%'; true"
    Start-Sleep -Milliseconds 500
    $over = Eval 'document.documentElement.scrollWidth > document.documentElement.clientWidth'
    $report["zoom$z"] = @{ overflowX = $over }
    Shot "08-record-zoom$z"
  }
  $null = Eval "document.body.style.zoom = ''; true"
  $null = Eval "__kwc.click('$($T.back)')"

  # 9 requests
  $cspCount = Eval 'window.__cspViolations'
  $other = Eval "performance.getEntriesByType('resource').map((e) => e.name).filter((u) => !u.startsWith(location.origin + '/') && !u.startsWith('blob:') && !u.startsWith('data:'))"
  Check 'requests: only this app, no CSP violation' (($cspCount -eq 0) -and (@($other).Count -eq 0)) @{ csp = $cspCount; other = $other }

  # 6 settings: a word and the font size, saved
  $null = Eval "(() => { const t = document.querySelector('#set-words'); t.value += '\n$($T.word)'; const r = document.querySelector('#set-font-large'); r.checked = true; r.dispatchEvent(new Event('change')); return __kwc.click('$($T.setSave)'); })()"
  $sp = Join-Path $data 'settings.json'
  for ($i = 0; $i -lt 40 -and -not ((Test-Path $sp) -and ((Read-Settings $sp).Contains([regex]::Unescape($T.word)))); $i++) { Start-Sleep -Milliseconds 250 }
  Check 'settings: the word is saved in settings.json' ((Test-Path $sp) -and ((Read-Settings $sp).Contains([regex]::Unescape($T.word)))) $null

  # 7 exit: a tidied file not saved
  $null = Send-Cdp 'DOM.getDocument' @{}
  $doc = Send-Cdp 'DOM.getDocument' @{}
  $node = Send-Cdp 'DOM.querySelector' @{ nodeId = $doc.root.nodeId; selector = '#pick' }
  $n0 = Eval "document.querySelectorAll('.file').length"
  $null = Send-Cdp 'DOM.setFileInputFiles' @{ nodeId = $node.nodeId; files = @($exitFile) }
  $null = Wait-For "document.querySelectorAll('.file').length === $($n0 + 1)" 30
  $null = Eval "(() => { const f = [...document.querySelectorAll('.file')].pop(); [...f.querySelectorAll('button')].find((b) => b.textContent === '$($T.tidyOne)').click(); return true; })()"
  $null = Wait-For "[...document.querySelectorAll('.file')].pop().querySelector('.result') !== null" 30
  $null = Eval "__kwc.click('$($T.exit)')"
  $asked = Wait-For "!document.querySelector('.exit-confirm').hidden" 5
  $askText = Eval "document.querySelector('.exit-confirm').innerText"
  Shot '09-exit-confirm'
  $null = Eval "__kwc.click('$($T.exitNo)')"
  $stillRunning = (-not $cmd1.HasExited) -and ((Find-Port) -eq $port)
  Check 'exit with an unsaved file: the confirm appears; "back" keeps the app' ($asked -and $stillRunning -and ($askText -match '1')) @{ text = $askText.Length }
  $null = Eval "__kwc.click('$($T.exit)')"
  $null = Wait-For "!document.querySelector('.exit-confirm').hidden" 5
  $null = Eval "__kwc.click('$($T.exitYes)')"
  $closed = $cmd1.WaitForExit(15000)
  $doneShown = Wait-For "document.body.innerText.includes('$($T.exitDone)')" 5
  Start-Sleep -Seconds 1
  Shot '10-exited'
  Check 'exit without saving: the black window closes, the page says so' ($closed -and $doneShown -and ((Find-Port) -eq 0)) @{ closed = $closed; message = $doneShown }

  # 6 start again: the settings are still there
  $cmd3 = Start-Launcher
  $port3 = Wait-Port
  Connect-Page $port3
  $null = Eval $js
  $kept = Eval "({ word: document.querySelector('#set-words').value.split('\n').includes('$($T.word)'), font: document.documentElement.classList.contains('font-large'), radio: document.querySelector('#set-font-large').checked })"
  Shot '11-restarted'
  Check 'start again: the word and the font size are kept' ($kept.word -and $kept.font -and $kept.radio) $kept
  $null = Eval "__kwc.click('$($T.exit)')"
  $closed3 = $cmd3.WaitForExit(15000)
  Check 'exit with nothing unsaved: no confirm, the black window closes' $closed3 $null
} catch {
  Write-Output ('ERROR ' + $_.Exception.Message + ' at line ' + $_.InvocationInfo.ScriptLineNumber)
  $fail.Add('error')
  try { Shot '99-error' } catch { }
} finally {
  $report['failed'] = $fail
  [IO.File]::WriteAllText((Join-Path $Out 'flow.json'), ($report | ConvertTo-Json -Depth 8), (New-Object Text.UTF8Encoding($false)))
  foreach ($c in @($cmd1, $cmd3)) { if ($c -and -not $c.HasExited) { Stop-Process -Id $c.Id -Force -ErrorAction SilentlyContinue } }
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*server.ps1*' -and $_.CommandLine -like "*$work*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge $started } | Stop-Process -Force -ErrorAction SilentlyContinue
  Get-Process EXCEL -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge $started } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
  if (Test-Path $data) { Remove-Item -Recurse -Force $data }
  if (Test-Path $backup) { Move-Item $backup $data }
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
if ($fail.Count -eq 0) { Write-Output 'FLOW PASS' } else { Write-Output ('FLOW FAIL: ' + ($fail -join ' / ')); exit 1 }
