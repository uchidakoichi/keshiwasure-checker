# SPDX-License-Identifier: AGPL-3.0-only
# Check restore.bat on Windows: run it for each case made by make-restore-cases.ts and check the result.
#   powershell -File restore-check.ps1 -Cases <local\vm-restore folder>
#   one two nonl lf bom txttxt bare : OK, every file of expected.txt is in the folder of restore.bat (Japanese names too),
#                                     version.txt is the new version, no zip, no .b64, no work folder left
#   update   : same, and the old parts (files with the text "old") are gone, the user's own file ("mine") is kept
#   migrate  : same as one (the old KeshiwasureChecker-<version> folder and zip may stay)
#   bad      : ERROR (SHA-256 does not match), no zip, no .b64, no app file written
#   badchar  : ERROR (could not restore: base64 fails), no zip, no .b64, no app file written
#   missing  : ERROR (a part is missing), no zip, no app file written
#   notempty : ERROR (this folder has other files), no zip, no app file written
param([Parameter(Mandatory = $true)][string]$Cases)
$ErrorActionPreference = 'Stop'
$work = Join-Path $env:TEMP ('kwc-restore-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null
$expected = [IO.File]::ReadAllLines((Join-Path $Cases 'expected.txt'), [Text.Encoding]::UTF8) | Where-Object { $_ }
$env:KWC_NO_OPEN = '1'
$fail = 0
foreach ($c in @('one', 'two', 'nonl', 'lf', 'bom', 'txttxt', 'bare', 'update', 'migrate', 'bad', 'badchar', 'missing', 'notempty')) {
  $dir = Join-Path $work $c
  Copy-Item -Recurse (Join-Path $Cases $c) $dir
  $bat = Join-Path $dir 'restore.bat'
  $text = [IO.File]::ReadAllText($bat)
  $name = ([regex]::Match($text, 'set "NAME=([^"]+)"')).Groups[1].Value
  $version = ([regex]::Match($name, '^KeshiwasureChecker-(.+)\.zip$')).Groups[1].Value
  # pause reads from nul and goes on
  $ErrorActionPreference = 'Continue'
  $out = (cmd /c "`"$bat`" < nul 2>&1") -join ' '
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  $hasZip = Test-Path -LiteralPath (Join-Path $dir $name)
  $leftB64 = @(Get-ChildItem $dir -Filter '*.zip.b64').Count
  $leftWork = Test-Path -LiteralPath (Join-Path $dir 'KeshiwasureChecker-update')
  $present = @($expected | Where-Object { Test-Path -LiteralPath (Join-Path $dir $_) }).Count
  $ok = $false
  if ($c -in @('bad', 'badchar', 'missing', 'notempty')) {
    $want = @{ missing = 'text file is missing'; bad = 'SHA-256 does not match'; badchar = 'could not restore the zip'; notempty = 'this folder has other files' }[$c]
    $ok = ($code -ne 0) -and ($out -match [regex]::Escape($want)) -and ($out -notmatch 'Could Not Find') -and (-not $hasZip) -and ($leftB64 -eq 0) -and (-not $leftWork) -and ($present -eq 0)
    Write-Output ("{0,-8} exit={1} zip-left={2} .b64-left={3} work-left={4} app-files={5}" -f $c, $code, $hasZip, $leftB64, $leftWork, $present)
  } else {
    $ver = ([IO.File]::ReadAllText((Join-Path $dir 'version.txt'))).Trim()
    $ok = ($code -eq 0) -and ($out -match 'OK: updated') -and ($out -match [regex]::Escape("Now installed: $version")) -and (-not $hasZip) -and ($leftB64 -eq 0) -and (-not $leftWork) -and ($present -eq $expected.Count) -and ($ver -eq $version)
    $extra = ''
    if ($c -eq 'update') {
      $all = @(Get-ChildItem $dir -Recurse -File)
      $old = @($all | Where-Object { $_.Length -lt 16 -and ([IO.File]::ReadAllText($_.FullName)).Trim() -match '^(old|@echo old)$' }).Count
      $mine = @($all | Where-Object { $_.Length -lt 16 -and ([IO.File]::ReadAllText($_.FullName)) -eq 'mine' }).Count
      $ok = $ok -and ($old -eq 0) -and ($mine -eq 1) -and ($out -match 'was 0\.0\.1')
      $extra = " old-left=$old mine-kept=$mine"
    }
    Write-Output ("{0,-8} exit={1} version={2} zip-left={3} .b64-left={4} work-left={5} files={6}/{7}{8}" -f $c, $code, $ver, $hasZip, $leftB64, $leftWork, $present, $expected.Count, $extra)
  }
  Write-Output ("         says: " + ($out -replace '\s+', ' ').Trim())
  if (-not $ok) { Write-Output "         FAIL ($c)"; $fail++ }
}
Remove-Item -Recurse -Force $work
if ($fail -eq 0) { Write-Output 'RESTORE PASS' } else { Write-Output "RESTORE FAIL ($fail)"; exit 1 }
