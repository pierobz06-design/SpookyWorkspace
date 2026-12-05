<#
  Abre SpookyWorkspace (lo usa el acceso directo).
  1. Si el servidor no está activo, lo inicia en segundo plano, sin ventana de consola.
  2. Abre la interfaz en Microsoft Edge en modo aplicación: ventana propia con los
     controles normales de Windows, sin barra de direcciones.
  No necesita permisos de administrador ni abre puertos a la red (solo 127.0.0.1).
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $root 'data\production'
$runtimeFile = Join-Path $dataDir 'server.json'
$logFile = Join-Path $dataDir 'logs\server.log'

function Show-Error([string]$message) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($message, 'SpookyWorkspace', 'OK', 'Error') | Out-Null
}

# Devuelve el servidor activo (pid vivo y que responde) o $null.
function Get-ActiveServer {
  if (-not (Test-Path $runtimeFile)) { return $null }
  try {
    $info = Get-Content $runtimeFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not (Get-Process -Id $info.pid -ErrorAction SilentlyContinue)) { return $null }
    $response = Invoke-WebRequest "http://127.0.0.1:$($info.port)/api/health" -UseBasicParsing -TimeoutSec 2
    if ($response.StatusCode -eq 200) { return $info }
  } catch { }
  return $null
}

$server = Get-ActiveServer
if (-not $server) {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { Show-Error 'No se encontró Node.js. Instala Node.js 24 o superior y vuelve a intentarlo.'; exit 1 }
  if (-not (Test-Path (Join-Path $root 'dist\web\index.html'))) {
    Show-Error "La interfaz no está compilada.`nAbre una terminal en $root y ejecuta: npm run build"
    exit 1
  }

  New-Item -ItemType Directory -Force (Split-Path $logFile) | Out-Null
  if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 5MB) { Move-Item $logFile "$logFile.1" -Force }

  # cmd.exe oculto ejecuta Node y guarda su salida en el registro.
  $command = "`"`"$node`" app\server\main.ts --env=production >> `"$logFile`" 2>&1`""
  Start-Process -FilePath $env:ComSpec -ArgumentList "/d /s /c $command" -WorkingDirectory $root -WindowStyle Hidden

  $deadline = (Get-Date).AddSeconds(20)
  while (-not $server -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 150
    $server = Get-ActiveServer
  }
  if (-not $server) { Show-Error "No se pudo iniciar SpookyWorkspace.`nRevisa el registro: $logFile"; exit 1 }
}

$url = "http://127.0.0.1:$($server.port)/auth/session?t=$($server.token)"
$edge = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($edge) { Start-Process -FilePath $edge -ArgumentList "--app=$url" }
else { Start-Process $url }
