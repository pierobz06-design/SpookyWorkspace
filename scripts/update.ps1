<#
  Actualización asistida de SpookyWorkspace (§59). Uso: npm run update
  1. Comprueba que la aplicación esté cerrada y que no haya cambios tuyos sin confirmar en el código.
  2. Consulta GitHub y muestra qué cambió. Si no hay nada nuevo, termina sin tocar nada.
  3. Con tu confirmación: copia de seguridad de la base, descarga (solo avance rápido, nunca mezcla),
     instalación de las versiones exactas (sin scripts de paquetes, ver .npmrc) y compilación de la interfaz.
  Tus datos (data\), copias (backups\) y proyectos no se tocan. Nunca borra ni sobrescribe ediciones locales.
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$runtimeFile = Join-Path $root 'data\production\server.json'

function Stop-Update([string]$message) {
  Write-Host ''
  Write-Host $message -ForegroundColor Yellow
  exit 1
}

function Invoke-Step([string]$title, [scriptblock]$action) {
  Write-Host "`n$title" -ForegroundColor Cyan
  & $action
  if ($LASTEXITCODE -ne 0) { Stop-Update "Falló: $title. No se continuó. Tus datos no se tocaron; revisa el mensaje de arriba." }
}

Write-Host 'Actualización de SpookyWorkspace' -ForegroundColor Cyan

# 1. La aplicación debe estar cerrada (el servidor usa la base y los archivos compilados).
if (Test-Path $runtimeFile) {
  try {
    $info = Get-Content $runtimeFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if (Get-Process -Id $info.pid -ErrorAction SilentlyContinue) {
      Stop-Update 'SpookyWorkspace está abierto. Ciérralo desde Configuración → Acerca de → Cerrar y vuelve a ejecutar la actualización.'
    }
  } catch { }
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Stop-Update 'Git no está instalado: no se puede actualizar automáticamente.' }

# 2. Sin cambios propios sin confirmar (no se sobrescribe nada tuyo).
$pending = git status --porcelain
if ($pending) {
  Write-Host $pending
  Stop-Update 'Hay cambios en el código sin confirmar (lista de arriba). Confírmalos o guárdalos aparte antes de actualizar.'
}
$branch = (git rev-parse --abbrev-ref HEAD).Trim()

Invoke-Step 'Consultando GitHub…' { git fetch --quiet origin $branch }
$news = git log --oneline "HEAD..origin/$branch"
if (-not $news) {
  Write-Host "`nYa tienes la última versión. No se cambió nada." -ForegroundColor Green
  exit 0
}
$ahead = git log --oneline "origin/$branch..HEAD"
if ($ahead) { Stop-Update 'Tu copia tiene commits que no están en GitHub. Súbelos o revísalos antes de actualizar (no se mezcla nada automáticamente).' }

Write-Host "`nNovedades:" -ForegroundColor Cyan
$news | ForEach-Object { Write-Host "  · $_" }
$answer = Read-Host "`n¿Actualizar ahora? Se hará antes una copia de seguridad (s/n)"
if ($answer -notmatch '^(s|si|sí|y|yes)$') { Write-Host 'Cancelado. No se cambió nada.'; exit 0 }

# 3. Copia, descarga, dependencias exactas y compilación.
if (Test-Path (Join-Path $root 'data\production\spooky.db')) {
  Invoke-Step 'Copia de seguridad de la base…' { npm run --silent db:backup }
}
Invoke-Step 'Descargando la actualización…' { git merge --ff-only --quiet "origin/$branch" }
Invoke-Step 'Instalando dependencias (versiones exactas)…' { npm ci --no-audit --no-fund }
Invoke-Step 'Compilando la interfaz…' { npm run --silent build }

Write-Host "`nListo. Abre SpookyWorkspace con su acceso directo. Si la base necesita cambios, se aplican solos al abrir (con copia previa automática)." -ForegroundColor Green
