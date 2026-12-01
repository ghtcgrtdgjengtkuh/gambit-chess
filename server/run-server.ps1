$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
Set-Location $root

Write-Host '=== GAMBIT: запуск лобби-сервера на этом ноутбуке ===' -ForegroundColor Cyan

# 1. Зависимости
if (-not (Test-Path (Join-Path $here 'node_modules\ws'))) {
  Write-Host 'Устанавливаю зависимости...' -ForegroundColor Yellow
  Push-Location $here
  & npm.cmd install --no-audit --no-fund
  Pop-Location
}

# 2. cloudflared (публичный туннель)
$cf = Join-Path $here 'cloudflared.exe'
if (-not (Test-Path $cf)) {
  Write-Host 'Скачиваю cloudflared...' -ForegroundColor Yellow
  Invoke-WebRequest -UseBasicParsing `
    'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' `
    -OutFile $cf
}

# 3. Убить прошлые запуски этого сервера/туннеля
Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and (
    $_.CommandLine -match 'server[\\/]server\.js' -or
    $_.Name -eq 'cloudflared.exe'
  )
} | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }
Start-Sleep -Milliseconds 500

# 4. Свободный порт
function Get-FreePort {
  foreach ($p in 8080..8090) {
    $l = $null
    try {
      $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p)
      $l.Start(); $l.Stop(); return $p
    } catch { if ($l) { try { $l.Stop() } catch {} } }
  }
  return 8080
}
$port = Get-FreePort

# 5. Запуск Node-сервера
$tmp = $env:TEMP
$srvOut = Join-Path $tmp 'gambit-srv.out'
$srvErr = Join-Path $tmp 'gambit-srv.err'
$env:PORT = [string]$port
$node = Start-Process -FilePath 'node' -ArgumentList 'server\server.js' `
  -WorkingDirectory $root -RedirectStandardOutput $srvOut -RedirectStandardError $srvErr `
  -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2

# 6. Запуск туннеля
$cfOut = Join-Path $tmp 'gambit-cf.out'
$cfErr = Join-Path $tmp 'gambit-cf.err'
foreach ($f in @($cfOut, $cfErr)) { if (Test-Path $f) { Remove-Item $f -Force -ErrorAction SilentlyContinue } }
$tunnel = Start-Process -FilePath $cf -ArgumentList 'tunnel', '--url', "http://localhost:$port", '--no-autoupdate' `
  -RedirectStandardOutput $cfOut -RedirectStandardError $cfErr -PassThru -WindowStyle Hidden

# 7. Дождаться публичного адреса
$url = $null
for ($i = 0; $i -lt 45; $i++) {
  Start-Sleep -Seconds 1
  $txt = ''
  foreach ($f in @($cfErr, $cfOut)) { if (Test-Path $f) { $txt += (Get-Content $f -Raw -ErrorAction SilentlyContinue) } }
  $m = [regex]::Match($txt, 'https://[a-z0-9-]+\.trycloudflare\.com')
  if ($m.Success) { $url = $m.Value; break }
}

if (-not $url) {
  Write-Host 'Не удалось получить публичный адрес туннеля.' -ForegroundColor Red
  Write-Host "Логи: $cfErr"
  Read-Host 'Нажмите Enter, чтобы выйти'
  exit 1
}

$url | Set-Content (Join-Path $here 'last-url.txt') -Encoding UTF8

Write-Host ''
Write-Host 'Сервер запущен! Публичная ссылка:' -ForegroundColor Green
Write-Host "  $url" -ForegroundColor White
Write-Host ''
Write-Host 'Как играть:' -ForegroundColor Cyan
Write-Host '  1. Открой эту ссылку (откроется сайт GAMBIT).'
Write-Host '  2. Новая партия -> Лобби -> Создать лобби.'
Write-Host '  3. Нажми «Копировать» и отправь ссылку другу в любой стране.'
Write-Host ''
Write-Host 'Не закрывай это окно и не выключай ноут, пока играете.' -ForegroundColor Yellow
Write-Host 'Ссылка меняется при каждом перезапуске — просто раздай новую.' -ForegroundColor Yellow
Write-Host ''

Start-Process $url

# Держим окно живым, пока работают процессы
while ($true) {
  Start-Sleep -Seconds 5
  if ($node.HasExited) { Write-Host 'Node-сервер остановился.' -ForegroundColor Red; break }
  if ($tunnel.HasExited) { Write-Host 'Туннель остановился.' -ForegroundColor Red; break }
}
Read-Host 'Нажмите Enter, чтобы закрыть'
