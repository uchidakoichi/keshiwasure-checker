@echo off
REM SPDX-License-Identifier: AGPL-3.0-only
REM Start KeshiwasureChecker. The app files are in the "app" folder next to this file.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Root "%~dp0app"
if errorlevel 1 (
  echo.
  echo Failed to start. See the message above.
  pause
)
