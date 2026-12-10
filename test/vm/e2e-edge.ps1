# SPDX-License-Identifier: AGPL-3.0-only
# End-to-end check on Windows + Edge: start the staged app, put a synthetic JPEG, PNG, TIFF, PDF, CSV, TXT, DOCX, XLSX or PPTX,
# press the tidy button through the DevTools protocol (if the file has one), and read the result text.
# A review-only file has no tidy button: then the file card itself is the result.
#   powershell -File e2e-edge.ps1 -Stage <staged folder> -Sample <file> [-Expect <regex on the result text>] [-Name <file name, ASCII or \u escapes>]
#     [-ReviewOnly]  fail if the file offers the tidy button
#     [-AddWord <word, \u escapes>]  add a forbidden word in the settings, save, reload the page, and check it is read back
#     [-ZipNames <names joined by ~, \u escapes>]  save the tidied ZIP, open it with the Explorer ZIP folder (Shell.Application)
#                    and check the file names inside are exactly these (Japanese names must not be garbled)
#     [-WaitSeconds <n>]  how long to wait for the check and for the tidy (default 60; use more for a big video)
#     [-SaveSize]  press save with the save picker replaced, and check the saved data has the same size as the sample (video)
#   Prints the time of the check and the tidy, and the peak memory (working set) of all Edge processes.
param([Parameter(Mandatory = $true)][string]$Stage, [Parameter(Mandatory = $true)][string]$Sample, [string]$Expect = '\u3042\u3068 0 \u4ef6', [string]$Name = '', [string]$AddWord = '', [switch]$ReviewOnly, [string]$ZipNames = '', [int]$WaitSeconds = 60, [switch]$SaveSize)
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:TEMP ('kwc-e2e-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null
Copy-Item -Recurse $Stage (Join-Path $work 'app-folder')
$base = if ($Name) { [regex]::Unescape($Name) } else { 'sample-check' + [IO.Path]::GetExtension($Sample) }
$jpg = Join-Path $work $base
Copy-Item $Sample $jpg
$data = Join-Path $work 'data'
$port = 48280; $dbg = 9333

$srv = Start-Process powershell -PassThru -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$work\app-folder\server.ps1`" -Root `"$work\app-folder\app`" -DataDir `"$data`" -NoBrowser -BasePort $port"
$edgeExe = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$edge = Start-Process $edgeExe -PassThru -ArgumentList "--remote-debugging-port=$dbg --user-data-dir=`"$work\edge`" --no-first-run http://localhost:$port/"

function Send-Cdp($ws, [int]$id, [string]$method, $params) {
  $msg = @{ id = $id; method = $method; params = $params } | ConvertTo-Json -Depth 10 -Compress
  $buf = [Text.Encoding]::UTF8.GetBytes($msg)
  $ws.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $buf)), 'Text', $true, [Threading.CancellationToken]::None).Wait()
  while ($true) {
    $ms = New-Object IO.MemoryStream
    do {
      $chunk = New-Object byte[] 65536
      $r = $ws.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(, $chunk)), [Threading.CancellationToken]::None).Result
      $ms.Write($chunk, 0, $r.Count)
    } while (-not $r.EndOfMessage)
    $o = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
    if ($o.id -eq $id) { return $o.result }
  }
}
$script:peak = 0
function Measure-Edge { $ws = (Get-Process msedge -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum; if ($ws -gt $script:peak) { $script:peak = $ws } }
function Wait-For($ws, [string]$expr) {
  for ($i = 0; $i -lt $WaitSeconds * 2; $i++) { Measure-Edge; if ((Eval $ws ($script:id++) $expr) -eq $true) { return $true }; Start-Sleep -Milliseconds 500 }
  return $false
}
function Eval($ws, [int]$id, [string]$expr) { (Send-Cdp $ws $id 'Runtime.evaluate' @{ expression = $expr; returnByValue = $true; awaitPromise = $true }).result.value }

try {
  $target = $null
  for ($i = 0; $i -lt 40 -and -not $target; $i++) {
    Start-Sleep -Milliseconds 500
    try { $target = (Invoke-RestMethod "http://127.0.0.1:$dbg/json") | Where-Object { $_.type -eq 'page' -and $_.url -like "http://localhost:$port/*" } | Select-Object -First 1 } catch { }
  }
  if (-not $target) { throw 'Edge page not found' }
  $ws = New-Object Net.WebSockets.ClientWebSocket
  $ws.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
  $id = 1
  for ($i = 0; $i -lt 40; $i++) { if ((Eval $ws ($id++) "document.querySelector('#pick') !== null") -eq $true) { break }; Start-Sleep -Milliseconds 250 }
  Write-Output ('EDGE ' + (Eval $ws ($id++) 'navigator.userAgent'))
  if ($AddWord) {
    $w = [regex]::Unescape($AddWord)
    $wj = ConvertTo-Json $w
    for ($i = 0; $i -lt 40; $i++) { if ((Eval $ws ($id++) "document.querySelector('#set-words').value.length > 0") -eq $true) { break }; Start-Sleep -Milliseconds 250 }
    $null = Eval $ws ($id++) "(() => { const t = document.querySelector('#set-words'); t.value += '\n' + $wj; [...document.querySelectorAll('button')].find(b => b.textContent === '\u8a2d\u5b9a\u3092\u4fdd\u5b58').click(); return true; })()"
    $sp = Join-Path $data 'settings.json'
    for ($i = 0; $i -lt 40 -and -not (Test-Path $sp); $i++) { Start-Sleep -Milliseconds 250 }
    Write-Output ('SETTINGS saved has word: ' + [bool]((Test-Path $sp) -and ([IO.File]::ReadAllText($sp, [Text.Encoding]::UTF8).Contains($w))))
    $null = Send-Cdp $ws ($id++) 'Page.reload' @{ ignoreCache = $true }
    Start-Sleep -Milliseconds 1000
    $back = $false
    for ($i = 0; $i -lt 40 -and -not $back; $i++) { $back = (Eval $ws ($id++) "(document.querySelector('#set-words') || {value:''}).value.split('\n').includes($wj)") -eq $true; if (-not $back) { Start-Sleep -Milliseconds 250 } }
    Write-Output "SETTINGS read back after reload: $back"
    if (-not $back) { Write-Output 'E2E FAIL (settings)'; exit 1 }
  }
  $doc = Send-Cdp $ws ($id++) 'DOM.getDocument' @{}
  $node = Send-Cdp $ws ($id++) 'DOM.querySelector' @{ nodeId = $doc.root.nodeId; selector = '#pick' }
  $null = Send-Cdp $ws ($id++) 'DOM.setFileInputFiles' @{ nodeId = $node.nodeId; files = @($jpg) }
  Measure-Edge; $before = $script:peak; $script:id = $id
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $null = Wait-For $ws "document.querySelector('.file') !== null"
  Write-Output ('CHECK seconds: {0:N1}' -f $sw.Elapsed.TotalSeconds)
  $id = $script:id
  $found = Eval $ws ($id++) "document.querySelector('.file') ? document.querySelector('.file').innerText : ''"
  Write-Output "FOUND: $($found -replace '\s+', ' ')"
  $hasTidy = Eval $ws ($id++) "[...document.querySelectorAll('button')].some(b => b.textContent === '\u6574\u3048\u308b')"
  if ($ReviewOnly -and $hasTidy -eq $true) { Write-Output 'E2E FAIL (tidy button on a review-only file)'; exit 1 }
  if ($hasTidy -eq $true) {
    $null = Eval $ws ($id++) "[...document.querySelectorAll('button')].find(b => b.textContent === '\u6574\u3048\u308b').click()"
    $sw.Restart(); $script:id = $id
    $null = Wait-For $ws "document.querySelector('.result') !== null"
    Write-Output ('TIDY seconds: {0:N1}' -f $sw.Elapsed.TotalSeconds)
    $id = $script:id
    $result = Eval $ws ($id++) "document.querySelector('.result') ? document.querySelector('.result').innerText : ''"
  } else {
    Write-Output 'NO TIDY BUTTON (review only)'
    $result = $found
  }
  Write-Output "RESULT: $($result -replace '\s+', ' ')"
  $logs = Get-ChildItem (Join-Path $data 'logs') -Filter '*.log' | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }
  Write-Output ('LOG has file name: ' + [bool]($logs -match [regex]::Escape([IO.Path]::GetFileNameWithoutExtension($base))))
  $csp = Eval $ws ($id++) 'window.__cspViolations'
  Write-Output "CSP violations: $csp"
  if ($csp -ne 0) { Write-Output 'E2E FAIL (CSP)'; exit 1 }
  if ($SaveSize) {
    $null = Eval $ws ($id++) "window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (d) => { window.__savedSize = d.size ?? d.length; await (d.slice ? d.slice(d.size - 1).arrayBuffer() : null); }, close: async () => { window.__closed = true; } }) }); true"
    $null = Eval $ws ($id++) "[...document.querySelectorAll('button')].find(b => b.textContent === '\u6574\u3048\u305f\u30d5\u30a1\u30a4\u30eb\u3092\u4fdd\u5b58').click()"
    $script:id = $id; $null = Wait-For $ws "window.__closed === true"; $id = $script:id
    $saved = Eval $ws ($id++) 'window.__savedSize'
    $want = (Get-Item $jpg).Length
    Write-Output "SAVED size: $saved (sample $want)"
    if ([int64]$saved -ne $want) { Write-Output 'E2E FAIL (saved size)'; exit 1 }
  }
  Write-Output ('EDGE peak memory MB: {0:N0} (at start {1:N0})' -f ($script:peak / 1MB), ($before / 1MB))
  if ($ZipNames) {
    # The save picker is replaced so the bytes come back through the DevTools protocol
    $null = Eval $ws ($id++) "window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (d) => { let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); window.__saved = btoa(s); }, close: async () => {} }) }); true"
    $null = Eval $ws ($id++) "[...document.querySelectorAll('button')].find(b => b.textContent === '\u6574\u3048\u305f\u30d5\u30a1\u30a4\u30eb\u3092\u4fdd\u5b58').click()"
    for ($i = 0; $i -lt 40; $i++) { if ((Eval $ws ($id++) "typeof window.__saved === 'string'") -eq $true) { break }; Start-Sleep -Milliseconds 250 }
    $out = Join-Path $work 'tidied.zip'
    [IO.File]::WriteAllBytes($out, [Convert]::FromBase64String((Eval $ws ($id++) 'window.__saved')))
    $shell = New-Object -ComObject Shell.Application
    $root = $shell.NameSpace($out).Self.Path
    function Get-ZipNames($folder) {
      foreach ($it in $folder.Items()) {
        if ($it.IsFolder) { Get-ZipNames $it.GetFolder } else { $it.Path.Substring($root.Length + 1).Replace('\', '/') }
      }
    }
    $got = @(Get-ZipNames ($shell.NameSpace($out)) | Sort-Object)
    $want = @([regex]::Unescape($ZipNames) -split '~' | Sort-Object)
    $same = ($got -join '|') -ceq ($want -join '|')
    Write-Output ('ZIP names (Explorer): ' + (($got | ForEach-Object { ($_.ToCharArray() | ForEach-Object { if ([int]$_ -lt 128) { $_ } else { '\u{0:x4}' -f [int]$_ } }) -join '' }) -join ' '))
    Write-Output "ZIP names match: $same"
    if (-not $same) { Write-Output 'E2E FAIL (zip names)'; exit 1 }
  }
  if ($result -match $Expect) { Write-Output 'E2E PASS' } else { Write-Output 'E2E FAIL'; exit 1 }
} finally {
  try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri "http://localhost:$port/api/shutdown" -Headers @{ 'X-KWC' = '1' } -Body '{}' | Out-Null } catch { }
  if ($edge -and -not $edge.HasExited) { Stop-Process -Id $edge.Id -Force -ErrorAction SilentlyContinue }
  Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $edgeExe -and $_.StartTime -ge $edge.StartTime } | Stop-Process -Force -ErrorAction SilentlyContinue
  if (-not $srv.HasExited) { Stop-Process -Id $srv.Id -Force }
}
