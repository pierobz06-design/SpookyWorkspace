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

# Ventanas de SpookyWorkspace ya abiertas (Edge en modo app). El título de la app siempre
# es "SpookyWorkspace" o empieza por "SpookyWorkspace · ".
Add-Type -Namespace Spooky -Name Win -MemberDefinition @"
  public delegate bool EnumProc(System.IntPtr h, System.IntPtr l);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, System.IntPtr l);
  [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);
  [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetClassName(System.IntPtr h, System.Text.StringBuilder s, int n);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr h);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);
  [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);
"@

function Get-AppWindows {
  $found = New-Object System.Collections.Generic.List[System.IntPtr]
  $callback = [Spooky.Win+EnumProc]{
    param($h, $l)
    if ([Spooky.Win]::IsWindowVisible($h)) {
      $title = New-Object System.Text.StringBuilder 512
      $class = New-Object System.Text.StringBuilder 256
      [void][Spooky.Win]::GetWindowText($h, $title, 512)
      [void][Spooky.Win]::GetClassName($h, $class, 256)
      $t = $title.ToString()
      if ($class.ToString() -eq "Chrome_WidgetWin_1" -and ($t -eq "SpookyWorkspace" -or $t.StartsWith("SpookyWorkspace · "))) {
        # Segunda barrera: solo ventanas de Microsoft Edge (VS Code también usa ventanas de Chromium).
        $procId = [uint32]0
        [void][Spooky.Win]::GetWindowThreadProcessId($h, [ref]$procId)
        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -eq "msedge") { $found.Add($h) }
      }
    }
    return $true
  }
  [void][Spooky.Win]::EnumWindows($callback, [System.IntPtr]::Zero)
  return $found
}

$server = Get-ActiveServer
if ($server) {
  # Ya está abierto: se trae la ventana existente al frente en lugar de abrir otra.
  $windows = Get-AppWindows
  if ($windows.Count -gt 0) {
    $w = $windows[0]
    if ([Spooky.Win]::IsIconic($w)) { [void][Spooky.Win]::ShowWindow($w, 9) }
    [void][Spooky.Win]::SetForegroundWindow($w)
    exit 0
  }
} else {
  # Las ventanas que quedaran abiertas son de una sesión anterior (ya no válida): se cierran.
  foreach ($w in Get-AppWindows) { [void][Spooky.Win]::PostMessage($w, 0x0010, [System.IntPtr]::Zero, [System.IntPtr]::Zero) }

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
