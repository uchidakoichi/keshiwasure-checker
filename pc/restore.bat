@echo off
REM SPDX-License-Identifier: AGPL-3.0-only
REM Restore KeshiwasureChecker 0.9.13 from 1 base64 text file(s), check its SHA-256 and install it into this folder (overwrite).
setlocal
cd /d "%~dp0"
set "NAME=KeshiwasureChecker-0.9.13.zip"
set "WORK=KeshiwasureChecker-update"
set "HASH=57459d43f5a01e0b4765caf445167fd120f02ddb33d94f72f0d59f2d8632da44"
echo KeshiwasureChecker 0.9.13
if exist "version.txt" (set /p OLDVER=<"version.txt") else set "OLDVER=none"
echo Installed now: %OLDVER%
set "P1=KeshiwasureChecker.b64.txt"
if not exist "%P1%" if exist "%P1%.txt" set "P1=%P1%.txt"
if not exist "%P1%" if exist "KeshiwasureChecker.b64" set "P1=KeshiwasureChecker.b64"
if not exist "%P1%" goto missing
set "KWC_HERE=%~dp0."
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d = $env:KWC_HERE; if (Test-Path -LiteralPath (Join-Path $d 'KeshiwasureChecker.bat')) { exit 0 }; $o = @(Get-ChildItem -LiteralPath $d | Where-Object { $_.Name -notmatch '^(restore\.bat|KeshiwasureChecker\.b64.*|KeshiwasureChecker-.*|desktop\.ini)$' }); if ($o.Count -gt 0) { exit 3 }; exit 0"
if %errorlevel% equ 3 goto notempty
if exist "%NAME%.b64" del "%NAME%.b64"
copy /b "%P1%" "%NAME%.b64" >nul
if %errorlevel% neq 0 goto fail
set "KWC_B64=%~dp0%NAME%.b64"
set "KWC_OUT=%~dp0%NAME%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $t = [IO.File]::ReadAllText($env:KWC_B64) -replace '[\s\uFEFF]',''; [IO.File]::WriteAllBytes($env:KWC_OUT, [Convert]::FromBase64String($t)) } catch { exit 1 }"
if %errorlevel% neq 0 goto fail
if exist "%NAME%.b64" del "%NAME%.b64"
certutil -hashfile "%NAME%" SHA256 | findstr /i /c:"%HASH%" >nul
if %errorlevel% neq 0 goto badhash
if exist "%WORK%" rmdir /s /q "%WORK%"
set "KWC_ZIP=%~dp0%NAME%"
set "KWC_WORK=%~dp0%WORK%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Expand-Archive -LiteralPath $env:KWC_ZIP -DestinationPath $env:KWC_WORK -ErrorAction Stop } catch { exit 1 }"
if %errorlevel% neq 0 goto unzipfail
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $new = Join-Path $env:KWC_WORK 'KeshiwasureChecker'; if (-not (Test-Path -LiteralPath (Join-Path $new 'KeshiwasureChecker.bat'))) { exit 1 }; Get-ChildItem -LiteralPath $new -Directory | ForEach-Object { $t = Join-Path $env:KWC_HERE $_.Name; if (Test-Path -LiteralPath $t) { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction Stop } }; Get-ChildItem -LiteralPath $new | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $env:KWC_HERE -Recurse -Force -ErrorAction Stop } } catch { exit 1 }"
if %errorlevel% neq 0 goto installfail
if exist "%WORK%" rmdir /s /q "%WORK%"
if exist "%NAME%" del "%NAME%"
echo OK: updated.
echo Now installed: 0.9.13 (was %OLDVER%)
echo SHA-256: %HASH%
echo Next: open KeshiwasureChecker.bat in this folder. Your settings are kept.
if not defined KWC_NO_OPEN start "" explorer "%~dp0"
pause
exit /b 0
:missing
echo ERROR: a .b64 text file is missing. Put it in this folder with its name as written on GitHub, and run again.
pause
exit /b 1
:notempty
echo ERROR: this folder has other files. Put restore.bat and the .b64 text in the app folder (where KeshiwasureChecker.bat is) or in an empty folder, and run again.
pause
exit /b 1
:badhash
if exist "%NAME%" del "%NAME%"
echo ERROR: SHA-256 does not match. Copy the .b64 text again (select all on the Raw page).
pause
exit /b 1
:unzipfail
if exist "%WORK%" rmdir /s /q "%WORK%"
echo ERROR: could not extract the zip. Right-click %NAME%, choose Extract All.
pause
exit /b 1
:installfail
echo ERROR: could not copy the new files. Close KeshiwasureChecker (the black window) and run restore.bat again.
pause
exit /b 1
:fail
if exist "%NAME%.b64" del "%NAME%.b64"
if exist "%NAME%" del "%NAME%"
echo ERROR: could not restore the zip. Copy the .b64 text again.
pause
exit /b 1
