# SPDX-License-Identifier: AGPL-3.0-only
# Test for launcher/server.ps1. Run on Windows PowerShell 5.1:
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\launcher\test-server.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$server = Join-Path $here '..\..\launcher\server.ps1'
$tmp = Join-Path $env:TEMP ('kwc-test-' + [guid]::NewGuid().ToString('N'))
$root = Join-Path $tmp 'app'
$data = Join-Path $tmp 'data'
New-Item -ItemType Directory -Force -Path $root, (Join-Path $data 'logs') | Out-Null
[IO.File]::WriteAllText((Join-Path $root 'index.html'), '<!doctype html><title>t</title>')
[IO.File]::WriteAllText((Join-Path $root 'a.mjs'), 'export {}')
$old = (Get-Date).AddDays(-31).ToString('yyyy-MM-dd') + '.log'
[IO.File]::WriteAllText((Join-Path $data "logs\$old"), 'old')
$port = 48180

$script:fail = 0
function Check($name, $cond) {
  if ($cond) { Write-Output "PASS $name" } else { Write-Output "FAIL $name"; $script:fail++ }
}
function Req($method, $path, $headers, $body) {
  $req = [Net.HttpWebRequest]::Create("http://localhost:$port$path")
  $req.Method = $method
  $req.Timeout = 5000
  if ($headers) { foreach ($k in $headers.Keys) { if ($k -eq 'Host') { $req.Host = $headers[$k] } else { $req.Headers[$k] = $headers[$k] } } }
  if ($body -ne $null) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($body)
    $req.ContentType = 'application/json'
    $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
  }
  try { $res = $req.GetResponse() } catch [Net.WebException] { $res = $_.Exception.Response; if (-not $res) { return @{ Status = 0; Body = ''; Headers = @{} } } }
  $sr = New-Object IO.StreamReader($res.GetResponseStream())
  $out = @{ Status = [int]$res.StatusCode; Body = $sr.ReadToEnd(); Headers = $res.Headers }
  $sr.Close(); $res.Close()
  return $out
}
$api = @{ 'X-KWC' = '1' }

$args1 = "-NoProfile -ExecutionPolicy Bypass -File `"$server`" -Root `"$root`" -DataDir `"$data`" -NoBrowser -BasePort $port"
$p1 = Start-Process powershell -ArgumentList $args1 -PassThru -WindowStyle Hidden
$ok = $false
for ($i = 0; $i -lt 15; $i++) { Start-Sleep -Milliseconds 300; if ((Req 'GET' '/api/ping' $api $null).Status -eq 200) { $ok = $true; break } }
Check 'server starts and ping returns 200' $ok

try {
  $r = Req 'GET' '/api/ping' $api $null
  Check 'ping body has app name' ($r.Body -match '"app":"KeshiwasureChecker"')
  Check 'settings without X-KWC is 403' ((Req 'GET' '/api/settings' $null $null).Status -eq 403)
  Check 'settings with other Origin is 403' ((Req 'GET' '/api/settings' @{ 'X-KWC' = '1'; 'Origin' = 'http://evil.example' } $null).Status -eq 403)
  $hs = (Req 'GET' '/api/settings' @{ 'X-KWC' = '1'; 'Host' = "evil.example:$port" } $null).Status; Check 'settings with other Host is refused (400 or 403)' ($hs -eq 400 -or $hs -eq 403)
  $r = Req 'GET' '/api/settings' $api $null
  Check 'settings default has schemaVersion' ($r.Status -eq 200 -and $r.Body -match '"schemaVersion"\s*:\s*1')
  Check 'PUT settings is 204' ((Req 'PUT' '/api/settings' $api '{"schemaVersion":1,"dept":"test-a"}').Status -eq 204)
  Check 'GET settings reads back' ((Req 'GET' '/api/settings' $api $null).Body -match 'test-a')
  Check 'second PUT is 204' ((Req 'PUT' '/api/settings' $api '{"schemaVersion":1,"dept":"test-b"}').Status -eq 204)
  Check 'second PUT makes .bak' ((Test-Path (Join-Path $data 'settings.json.bak')) -and ([IO.File]::ReadAllText((Join-Path $data 'settings.json.bak')) -match 'test-a'))
  Check 'PUT invalid JSON is 400' ((Req 'PUT' '/api/settings' $api '{not json').Status -eq 400)
  Check 'PUT over 1MB is 413' ((Req 'PUT' '/api/settings' $api ('{"x":"' + ('a' * 1100000) + '"}')).Status -eq 413)
  Check 'path traversal is 404' ((Req 'GET' '/../server.ps1' $null $null).Status -eq 404)
  $es = (Req 'GET' '/%2e%2e/server.ps1' $null $null).Status; Check "encoded traversal is refused (got $es)" ($es -ne 200 -and $es -ne 0)
  $r = Req 'GET' '/' $null $null
  Check 'index.html is served' ($r.Status -eq 200 -and $r.Body -match '<title>t</title>')
  Check 'index.html has CSP header' ($r.Headers['Content-Security-Policy'] -match "frame-ancestors 'none'")
  Check 'nosniff header' ($r.Headers['X-Content-Type-Options'] -eq 'nosniff')
  Check '.mjs is text/javascript' ((Req 'GET' '/a.mjs' $null $null).Headers['Content-Type'] -match '^text/javascript')
  Check 'missing file is 404' ((Req 'GET' '/nope.js' $null $null).Status -eq 404)
  Check 'POST log is 204' ((Req 'POST' '/api/log' $api '{"level":"info","message":"hello-test"}').Status -eq 204)
  $today = Join-Path $data ('logs\' + (Get-Date).ToString('yyyy-MM-dd') + '.log')
  Check 'log line written' ((Test-Path $today) -and ([IO.File]::ReadAllText($today) -match 'hello-test'))
  Check 'old log removed at start' (-not (Test-Path (Join-Path $data "logs\$old")))

  $p2 = Start-Process powershell -ArgumentList $args1 -PassThru -WindowStyle Hidden
  $null = $p2.Handle
  $exited = $p2.WaitForExit(30000)
  Check "second instance exits with 0 (exited=$exited code=$($p2.ExitCode))" ($exited -and $p2.ExitCode -eq 0)
  Check 'first instance still answers' ((Req 'GET' '/api/ping' $api $null).Status -eq 200)

  Check 'shutdown is 204' ((Req 'POST' '/api/shutdown' $api '{}').Status -eq 204)
  Check 'server process ends' ($p1.WaitForExit(10000))
} finally {
  if (-not $p1.HasExited) { Stop-Process -Id $p1.Id -Force }
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
if ($script:fail -gt 0) { Write-Output "FAILED $script:fail"; exit 1 } else { Write-Output 'ALL PASS'; exit 0 }
