# SPDX-License-Identifier: AGPL-3.0-only
# Check the two windows a person sees, on the signed-in desktop (vmrun.sh): the print preview of the record
# and the folder picker of "save all". The buttons are pressed with real mouse events (DevTools protocol),
# the windows are answered with keys, and the screen is saved at each step.
#   powershell -File e2e-dialogs.ps1 -Stage <KeshiwasureChecker folder> -Samples <folder> -Files <names joined by ~> -Out <folder>
param([Parameter(Mandatory = $true)][string]$Stage, [Parameter(Mandatory = $true)][string]$Samples, [Parameter(Mandatory = $true)][string]$Files,
  [Parameter(Mandatory = $true)][string]$Out, [int]$Zoom = 100, [string]$SaveRoot = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$work = Join-Path $env:TEMP ('kwc-dlg-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work, $Out | Out-Null
Get-ChildItem $Out | Remove-Item -Recurse -Force
Copy-Item -Recurse $Stage (Join-Path $work 'app-folder')
$in = Join-Path $work 'in'; New-Item -ItemType Directory -Path $in | Out-Null
$paths = @([regex]::Unescape($Files) -split '~' | ForEach-Object { Copy-Item (Join-Path $Samples $_) $in; Join-Path $in $_ })
# Edge refuses some folders (AppData: it says they hold system files); -SaveRoot chooses where the folder is made (default: Documents)
if (-not $SaveRoot) { $SaveRoot = [Environment]::GetFolderPath('MyDocuments') }
$saveDir = Join-Path $SaveRoot ('kwc-dlg-saved-' + [guid]::NewGuid().ToString('N').Substring(0, 8)); New-Item -ItemType Directory -Path $saveDir | Out-Null
$port = 48380; $dbg = 9336
$started = Get-Date
$srv = Start-Process powershell -PassThru -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$work\app-folder\server.ps1`" -Root `"$work\app-folder\app`" -DataDir `"$work\data`" -NoBrowser -BasePort $port"
$edgeExe = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
$edge = Start-Process $edgeExe -PassThru -ArgumentList "--remote-debugging-port=$dbg --user-data-dir=`"$work\edge`" --no-first-run --start-maximized http://localhost:$port/"
$shell = New-Object -ComObject WScript.Shell
$fail = New-Object Collections.Generic.List[string]
function Check([string]$what, [bool]$ok) { Write-Output ('{0} {1}' -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $what); if (-not $ok) { $fail.Add($what) } }
function Shot([string]$name) {
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object Drawing.Bitmap $b.Width, $b.Height
  $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size)
  $bmp.Save((Join-Path $Out "$name.png"), [Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
}
$script:id = 1
function Send-Cdp([string]$method, $params) {
  $myId = $script:id++
  $buf = [Text.Encoding]::UTF8.GetBytes((@{ id = $myId; method = $method; params = $params } | ConvertTo-Json -Depth 10 -Compress))
  $script:ws.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $buf)), 'Text', $true, [Threading.CancellationToken]::None).Wait()
  while ($true) {
    $ms = New-Object IO.MemoryStream
    do { $chunk = New-Object byte[] 1048576; $r = $script:ws.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(, $chunk)), [Threading.CancellationToken]::None).Result; $ms.Write($chunk, 0, $r.Count) } while (-not $r.EndOfMessage)
    $o = [Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
    if ($o.id -eq $myId) { return $o.result }
  }
}
function Eval([string]$e) { (Send-Cdp 'Runtime.evaluate' @{ expression = $e; returnByValue = $true; awaitPromise = $true }).result.value }
function Wait-For([string]$e, [int]$sec = 60) { for ($i = 0; $i -lt $sec * 4; $i++) { if ((Eval $e) -eq $true) { return $true }; Start-Sleep -Milliseconds 250 }; return $false }
# a real click (the folder picker needs a user gesture); the click is sent without waiting, because print() blocks the page
function Click-Button([string]$text) {
  $c = Eval "(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === '$text' && x.offsetParent !== null); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()"
  if (-not $c) { throw "button not found: $text" }
  foreach ($ev in 'mousePressed', 'mouseReleased') {
    $myId = $script:id++
    $buf = [Text.Encoding]::UTF8.GetBytes((@{ id = $myId; method = 'Input.dispatchMouseEvent'; params = @{ type = $ev; x = $c.x; y = $c.y; button = 'left'; clickCount = 1 } } | ConvertTo-Json -Compress))
    $script:ws.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(, $buf)), 'Text', $true, [Threading.CancellationToken]::None).Wait()
  }
}
function Focus-Edge { $null = $shell.AppActivate($edge.Id); Start-Sleep -Milliseconds 500 }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class KwcWin {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, string l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@
$uiaRoot = [Windows.Automation.AutomationElement]::RootElement
function Get-EdgeWindows {
  $ids = @(Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge $started } | ForEach-Object { $_.Id })
  $uiaRoot.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition) | Where-Object { $ids -contains $_.Current.ProcessId }
}
function Find-Window([scriptblock]$match, [int]$sec) {
  for ($i = 0; $i -lt $sec * 2; $i++) {
    foreach ($w in @(Get-EdgeWindows)) {
      if (& $match $w) { return $w }
      # a dialog may be a child of the Edge window
      $d = $w.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition) | Where-Object { & $match $_ } | Select-Object -First 1
      if ($d) { return $d }
    }
    Start-Sleep -Milliseconds 500
  }
  return $null
}
function Invoke-Button($win, [string]$automationId, [string]$name) {
  $b = $win.FindAll([Windows.Automation.TreeScope]::Descendants, (New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button))) |
    Where-Object { ($automationId -and $_.Current.AutomationId -eq $automationId) -or ($name -and $_.Current.Name -like "*$name*") } | Select-Object -First 1
  if (-not $b) { throw "dialog button not found: $automationId $name" }
  $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
$T = @{
  tidyAll = 'まとめて整える'; saveAll = '整えたファイルをまとめて保存'
  record = '確認の記録を作る'; print = '印刷'; back = '一覧に戻る'
}
try {
  $page = $null
  for ($i = 0; $i -lt 40 -and -not $page; $i++) { Start-Sleep -Milliseconds 500; try { $page = (Invoke-RestMethod "http://127.0.0.1:$dbg/json") | Where-Object { $_.type -eq 'page' -and $_.url -like "http://localhost:$port/*" } | Select-Object -First 1 } catch { } }
  if (-not $page) { throw 'Edge page not found' }
  $script:ws = New-Object Net.WebSockets.ClientWebSocket
  $script:ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).Wait()
  $null = Wait-For "document.querySelector('#pick') !== null" 30
  if ($Zoom -ne 100) { Focus-Edge; for ($i = 0; $i -lt ($Zoom - 100) / 25; $i++) { [Windows.Forms.SendKeys]::SendWait('^{ADD}'); Start-Sleep -Milliseconds 300 } }
  $doc = Send-Cdp 'DOM.getDocument' @{}
  $node = Send-Cdp 'DOM.querySelector' @{ nodeId = $doc.root.nodeId; selector = '#pick' }
  $null = Send-Cdp 'DOM.setFileInputFiles' @{ nodeId = $node.nodeId; files = $paths }
  $null = Wait-For "document.querySelectorAll('.file').length === $($paths.Count)" 60
  $null = Eval "[...document.querySelectorAll('button')].find((b) => b.textContent === '$($T.tidyAll)').click(); true"
  $null = Wait-For "[...document.querySelectorAll('button')].find((b) => b.textContent === '$($T.saveAll)')?.disabled === false" 60

  # close the "sync" bubble of a new Edge profile (it dims the page)
  foreach ($w in @(Get-EdgeWindows)) { try { Invoke-Button $w $null 'OK'; Write-Output 'EDGE bubble closed'; break } catch { } }
  Start-Sleep -Milliseconds 500
  # the folder picker of "save all"
  Focus-Edge
  Click-Button $T.saveAll
  Start-Sleep -Seconds 3
  Shot '01-folder-picker'
  # put the folder into the "Folder:" box of the Windows dialog and press "Select Folder" (UI Automation)
  # the dialog is the #32770 window that has the OK button (1); its "Folder:" box is the combo box 1148 (or the edit 1152)
  $btnCond = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
  $dlg = Find-Window { param($w) $w.Current.ClassName -eq '#32770' -and $w.FindFirst([Windows.Automation.TreeScope]::Descendants, $btnCond) } 10
  if (-not $dlg) { throw 'folder dialog not found' }
  $box = $null
  foreach ($aid in '1152', '1148') {
    $box = $dlg.FindFirst([Windows.Automation.TreeScope]::Descendants, (New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::AutomationIdProperty, $aid)))
    if ($box) { break }
  }
  if (-not $box) { throw 'folder box not found' }
  Write-Output ('FOLDER box: ' + $box.Current.AutomationId + ' ' + $box.Current.ControlType.ProgrammaticName)
  # go to the folder through the address bar of the dialog (Alt+D, the path, Enter), as a person would
  Write-Output ('SAVE dir: ' + $saveDir)
  $hd = [IntPtr]$dlg.Current.NativeWindowHandle
  $null = [KwcWin]::SetForegroundWindow($hd); Start-Sleep -Milliseconds 500
  [Windows.Forms.SendKeys]::SendWait('%d'); Start-Sleep -Milliseconds 500
  [Windows.Forms.SendKeys]::SendWait($saveDir); Start-Sleep -Milliseconds 300
  [Windows.Forms.SendKeys]::SendWait('{ENTER}'); Start-Sleep -Seconds 2
  Start-Sleep -Milliseconds 500
  Shot '02-folder-typed'
  # press "Select Folder" (IDOK) with BM_CLICK
  $ok = [KwcWin]::GetDlgItem($hd, 1)
  $null = [KwcWin]::SendMessage($ok, 0x00F5, [IntPtr]::Zero, $null)
  Start-Sleep -Seconds 2
  Shot '03-permission'
  # Edge asks whether the site may edit files in the folder: press the button that allows it
  $allow = [regex]::Unescape('\u8a31\u53ef')
  $btn = $null
  for ($i = 0; $i -lt 20 -and -not $btn; $i++) {
    foreach ($w in @(Get-EdgeWindows)) {
      $btn = $w.FindAll([Windows.Automation.TreeScope]::Descendants, (New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button))) |
        Where-Object { $_.Current.Name -like "*$allow*" } | Select-Object -First 1
      if ($btn) { break }
    }
    if (-not $btn) { Start-Sleep -Milliseconds 500 }
  }
  Write-Output ('PERMISSION button found: ' + [bool]$btn)
  if (-not $btn) {
    $all = foreach ($w in @(Get-EdgeWindows)) { $w.FindAll([Windows.Automation.TreeScope]::Descendants, (New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button))) | ForEach-Object { $_.Current.Name } }
    Write-Output ('BUTTONS ' + (($all | Where-Object { $_ } | ForEach-Object { ($_.ToCharArray() | ForEach-Object { if ([int]$_ -lt 128) { $_ } else { '\u{0:x4}' -f [int]$_ } }) -join '' }) -join ' | '))
  }
  if ($btn) { $btn.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke() }
  Start-Sleep -Seconds 3
  Shot '04-saved'
  $saved = @(Get-ChildItem $saveDir | ForEach-Object { $_.Name })
  Write-Output ('SAVED files: ' + $saved.Count)
  Check 'folder picker: the files are written into the chosen folder' ($saved.Count -ge 1)

  # the print preview of the record
  # these two need no user gesture; print() blocks the page, so it is pressed from a timer
  $null = Eval "window.__errs = []; window.addEventListener('error', (e) => window.__errs.push('error ' + (e.error && e.error.stack || e.message))); window.addEventListener('unhandledrejection', (e) => window.__errs.push('rejection ' + (e.reason && e.reason.stack || e.reason))); true"
  # "save all" ends a little after the files appear
  $free = Wait-For "[...document.querySelectorAll('button')].find((x) => x.textContent === '$($T.record)').disabled === false" 30
  Write-Output ('RECORD button enabled after save: ' + $free)
  $null = Eval "[...document.querySelectorAll('button')].find((b) => b.textContent === '$($T.record)').click(); true"
  $null = Wait-For "[...document.querySelectorAll('button')].some((b) => b.textContent === '$($T.print)' && b.offsetParent !== null)" 10
  Focus-Edge
  $null = Eval "setTimeout(() => [...document.querySelectorAll('button')].find((b) => b.textContent === '$($T.print)').click(), 200); true"
  Start-Sleep -Seconds 5
  Shot '05-print-preview'
  # press "Cancel" of the print preview (UI Automation)
  $cancel = [regex]::Unescape('\u30ad\u30e3\u30f3\u30bb\u30eb')
  $closedOk = $false
  foreach ($w in @(Get-EdgeWindows)) { try { Invoke-Button $w $null $cancel; $closedOk = $true; break } catch { } }
  Write-Output ('PRINT cancel pressed: ' + $closedOk)
  Start-Sleep -Seconds 2
  # the page cannot answer while the preview is open
  $errs = Eval "JSON.stringify(window.__errs)"
  Write-Output ('PAGE errors: ' + $errs)
  Shot '06-print-closed'
  Check 'print preview: opened and closed with Cancel, the page answers again, no page error' ($closedOk -and ((Eval '1 + 1') -eq 2) -and ($errs -eq '[]'))
} catch {
  Write-Output ('ERROR ' + $_.Exception.Message + ' at line ' + $_.InvocationInfo.ScriptLineNumber); $fail.Add('error')
  try { Shot '99-error' } catch { }
} finally {
  try { Invoke-WebRequest -UseBasicParsing -Method Post -Uri "http://localhost:$port/api/shutdown" -Headers @{ 'X-KWC' = '1' } -Body '{}' | Out-Null } catch { }
  Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.StartTime -ge $started } | Stop-Process -Force -ErrorAction SilentlyContinue
  if (-not $srv.HasExited) { Stop-Process -Id $srv.Id -Force }
  Start-Sleep -Seconds 1
  Remove-Item -Recurse -Force $work, $saveDir -ErrorAction SilentlyContinue
}
if ($fail.Count -eq 0) { Write-Output 'DIALOGS PASS' } else { Write-Output ('DIALOGS FAIL: ' + ($fail -join ' / ')); exit 1 }
