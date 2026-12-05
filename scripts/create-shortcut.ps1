<#
  Crea (o elimina con -Remove) los accesos directos de SpookyWorkspace en el Escritorio
  y en el menú Inicio del usuario actual. No requiere permisos de administrador.
  Uso: npm run shortcut          (crear)
       npm run shortcut -- -Remove   (eliminar)
#>
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $PSScriptRoot 'launch.ps1'
$icon = Join-Path $PSScriptRoot 'spooky.ico'
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$targets = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) |
  ForEach-Object { Join-Path $_ 'SpookyWorkspace.lnk' }

if ($Remove) {
  foreach ($t in $targets) {
    if (Test-Path $t) { Remove-Item $t; Write-Output "Eliminado: $t" }
  }
  exit 0
}

$shell = New-Object -ComObject WScript.Shell
foreach ($t in $targets) {
  $link = $shell.CreateShortcut($t)
  $link.TargetPath = $powershell
  $link.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcher`""
  $link.WorkingDirectory = $root
  $link.WindowStyle = 7  # minimizada: evita el parpadeo de la consola
  $link.IconLocation = "$icon,0"
  $link.Description = 'Abrir SpookyWorkspace'
  $link.Save()
  Write-Output "Creado: $t"
}
