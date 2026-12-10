# SPDX-License-Identifier: AGPL-3.0-only
# KeshiwasureChecker local server (Windows PowerShell 5.1). ASCII only.
# Serves the built app from -Root on http://localhost:<port>/ and keeps
# settings and logs under -DataDir. File contents never reach this server.
param(
  [Parameter(Mandatory = $true)][string]$Root,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA 'KeshiwasureChecker'),
  [switch]$NoBrowser,
  [int]$BasePort = 48080
)
$ErrorActionPreference = 'Stop'

$PortCount = 10
$LogKeepDays = 30
$MaxBody = 1048576
$Csp = "default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; script-src 'self'; style-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
$Mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'
  '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'; '.wasm' = 'application/wasm'
  '.woff2' = 'font/woff2'; '.bcmap' = 'application/octet-stream'
}

$Version = 'dev'
$verFile = Join-Path $PSScriptRoot 'version.txt'
if (Test-Path $verFile) { $Version = ([IO.File]::ReadAllText($verFile)).Trim() }

$RootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\')
$LogDir = Join-Path $DataDir 'logs'
$SettingsPath = Join-Path $DataDir 'settings.json'
$Utf8 = New-Object Text.UTF8Encoding($false)

function Write-Log([string]$level, [string]$message) {
  try {
    if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Force -Path $LogDir | Out-Null }
    $m = ($message -replace '[\r\n\t]', ' ')
    if ($m.Length -gt 2000) { $m = $m.Substring(0, 2000) }
    $line = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss') + "`t" + $level + "`t" + $m + "`r`n"
    [IO.File]::AppendAllText((Join-Path $LogDir ((Get-Date).ToString('yyyy-MM-dd') + '.log')), $line, $Utf8)
  } catch { }
}

function Remove-OldLogs {
  if (-not (Test-Path $LogDir)) { return }
  $limit = (Get-Date).Date.AddDays(-$LogKeepDays)
  foreach ($f in Get-ChildItem -Path $LogDir -Filter '*.log') {
    $d = [datetime]::MinValue
    if ([datetime]::TryParseExact($f.BaseName, 'yyyy-MM-dd', $null, 'None', [ref]$d) -and $d -lt $limit) {
      Remove-Item -Force $f.FullName
    }
  }
}

function Find-Running {
  for ($p = $BasePort; $p -lt $BasePort + $PortCount; $p++) {
    try {
      $req = [Net.HttpWebRequest]::Create("http://localhost:$p/api/ping")
      $req.Headers['X-KWC'] = '1'; $req.Timeout = 1500
      $res = $req.GetResponse(); $sr = New-Object IO.StreamReader($res.GetResponseStream()); $body = $sr.ReadToEnd(); $res.Close()
      if ($body -match '"app":"KeshiwasureChecker"') { return $p }
    } catch { }
  }
  return 0
}

function Open-Browser([string]$url) {
  if ($NoBrowser) { return }
  try { Start-Process 'msedge.exe' -ArgumentList $url } catch { Start-Process $url }
}

function Send([Net.HttpListenerResponse]$res, [int]$status, [string]$type, [byte[]]$body) {
  $res.StatusCode = $status
  $res.Headers['X-Content-Type-Options'] = 'nosniff'
  $res.Headers['Cache-Control'] = 'no-store'
  if ($type) { $res.ContentType = $type }
  if ($body) { $res.ContentLength64 = $body.Length; $res.OutputStream.Write($body, 0, $body.Length) }
  $res.Close()
}

function Read-Body([Net.HttpListenerRequest]$req) {
  if ($req.ContentLength64 -gt $MaxBody) { return $null }
  $ms = New-Object IO.MemoryStream
  $buf = New-Object byte[] 65536
  while (($n = $req.InputStream.Read($buf, 0, $buf.Length)) -gt 0) {
    $ms.Write($buf, 0, $n)
    if ($ms.Length -gt $MaxBody) { return $null }
  }
  return $Utf8.GetString($ms.ToArray())
}

function Test-Json([string]$text) {
  try { $null = ConvertFrom-Json $text; return $true } catch { return $false }
}

function Save-Settings([string]$json) {
  if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null }
  $tmp = $SettingsPath + '.tmp'
  [IO.File]::WriteAllText($tmp, $json, $Utf8)
  if (Test-Path $SettingsPath) { [IO.File]::Replace($tmp, $SettingsPath, $SettingsPath + '.bak') }
  else { [IO.File]::Move($tmp, $SettingsPath) }
}

function Handle-Api($ctx, [int]$port) {
  $req = $ctx.Request; $res = $ctx.Response
  $origin = $req.Headers['Origin']
  if ($req.Headers['X-KWC'] -ne '1' -or $req.Headers['Host'] -ne "localhost:$port" -or ($origin -and $origin -ne "http://localhost:$port")) {
    Send $res 403 $null $null; return $false
  }
  $path = $req.Url.AbsolutePath
  $json = 'application/json; charset=utf-8'
  if ($path -eq '/api/ping' -and $req.HttpMethod -eq 'GET') {
    Send $res 200 $json ($Utf8.GetBytes('{"app":"KeshiwasureChecker","version":"' + $Version + '"}')); return $false
  }
  if ($path -eq '/api/settings' -and $req.HttpMethod -eq 'GET') {
    $text = '{"schemaVersion":1}'
    if (Test-Path $SettingsPath) { $text = [IO.File]::ReadAllText($SettingsPath, $Utf8) }
    Send $res 200 $json ($Utf8.GetBytes($text)); return $false
  }
  $isPut = ($req.HttpMethod -eq 'PUT') -and ($path -eq '/api/settings')
  $isPost = ($req.HttpMethod -eq 'POST') -and (($path -eq '/api/log') -or ($path -eq '/api/shutdown'))
  if ($isPut -or $isPost) {
    $body = Read-Body $req
    if ($body -eq $null) { Send $res 413 $null $null; return $false }
    if ($path -eq '/api/shutdown') { Send $res 204 $null $null; return $true }
    if (-not (Test-Json $body)) { Send $res 400 $null $null; return $false }
    if ($path -eq '/api/settings') { Save-Settings $body }
    else {
      $o = ConvertFrom-Json $body
      $level = [string]$o.level
      if ($level -ne 'info' -and $level -ne 'warn' -and $level -ne 'error') { $level = 'info' }
      Write-Log $level ('app: ' + [string]$o.message)
    }
    Send $res 204 $null $null; return $false
  }
  Send $res 404 $null $null; return $false
}

function Handle-Static($ctx) {
  $req = $ctx.Request; $res = $ctx.Response
  if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') { Send $res 405 $null $null; return }
  $rel = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
  if ($rel -eq '/') { $rel = '/index.html' }
  if ($rel.Contains('..') -or $rel.Contains(':')) { Send $res 404 $null $null; return }
  $full = [IO.Path]::GetFullPath((Join-Path $RootFull ($rel.TrimStart('/').Replace('/', '\'))))
  if (-not $full.StartsWith($RootFull + '\', [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $full -PathType Leaf)) {
    Send $res 404 $null $null; return
  }
  $ext = [IO.Path]::GetExtension($full).ToLowerInvariant()
  $type = $Mime[$ext]; if (-not $type) { $type = 'application/octet-stream' }
  $res.Headers['Content-Security-Policy'] = $Csp
  Send $res 200 $type ([IO.File]::ReadAllBytes($full))
}

# --- start ---
$mutex = New-Object Threading.Mutex($false, 'Local\KeshiwasureChecker')
$owned = $false
try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
if (-not $owned) {
  $p = Find-Running
  if ($p -gt 0) { Write-Output "Already running on port $p"; Open-Browser "http://localhost:$p/"; exit 0 }
  Write-Output 'Another copy is starting. Please wait and try again.'
  exit 0
}

try {
  if (-not (Test-Path (Join-Path $RootFull 'index.html'))) { throw "App files not found: $RootFull\index.html" }
  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  Remove-OldLogs

  $listener = $null; $port = 0
  for ($p = $BasePort; $p -lt $BasePort + $PortCount; $p++) {
    $l = New-Object Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    try { $l.Start(); $listener = $l; $port = $p; break } catch { $l.Close() }
  }
  if (-not $listener) { throw "No free port in $BasePort-$($BasePort + $PortCount - 1)" }

  Write-Log 'info' "server start port=$port version=$Version"
  Write-Output "KeshiwasureChecker $Version : http://localhost:$port/  (close this window to stop)"
  Open-Browser "http://localhost:$port/"

  $stop = $false
  while (-not $stop) {
    $ctx = $listener.GetContext()
    try {
      if (-not [Net.IPAddress]::IsLoopback($ctx.Request.RemoteEndPoint.Address)) { Send $ctx.Response 403 $null $null; continue }
      if ($ctx.Request.Url.AbsolutePath.StartsWith('/api/')) { $stop = Handle-Api $ctx $port }
      else { Handle-Static $ctx }
    } catch {
      Write-Log 'error' ('server: ' + $_.Exception.GetType().Name + ' at ' + $ctx.Request.HttpMethod + ' ' + $ctx.Request.Url.AbsolutePath)
      try { Send $ctx.Response 500 $null $null } catch { }
    }
  }
  Write-Log 'info' 'server stop'
  $listener.Stop()
} catch {
  Write-Log 'error' ('server start failed: ' + $_.Exception.Message)
  Write-Output ('ERROR: ' + $_.Exception.Message)
  exit 1
} finally {
  $mutex.ReleaseMutex()
}
