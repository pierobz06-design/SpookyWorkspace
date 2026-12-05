import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Integración con el escritorio: Visual Studio Code (§33), el Explorador de Windows y el
 * selector de carpetas nativo. Se usan los programas oficiales; no se automatiza ninguna interfaz.
 */

export interface VSCodeInfo {
  available: boolean;
  version: string | null;
}

interface VSCodeBinary {
  exe: string;
  cli: string;
  version: string | null;
}

let cached: VSCodeBinary | null | undefined;

/**
 * Localiza VS Code a partir del comando oficial `code` del PATH. Se llama a Code.exe con su
 * cli.js (lo mismo que hace code.cmd) para no pasar por cmd.exe y evitar problemas de comillas.
 */
function findVSCode(): VSCodeBinary | null {
  if (cached !== undefined) return cached;
  cached = null;
  for (const dir of (process.env['PATH'] ?? '').split(path.delimiter)) {
    if (!dir || !fs.existsSync(path.join(dir, 'code.cmd'))) continue;
    const appDir = path.resolve(dir, '..');
    const exe = path.join(appDir, 'Code.exe');
    // Las versiones recientes guardan cli.js en una subcarpeta que cambia con cada actualización
    // (p. ej. "fd90a6deb0\resources\app\out\cli.js"): se lee la ruta del propio code.cmd oficial.
    let cliRelative = path.join('resources', 'app', 'out', 'cli.js');
    try {
      const script = fs.readFileSync(path.join(dir, 'code.cmd'), 'utf8');
      const match = /%~dp0\.\.\\([^"]*?cli\.js)"/i.exec(script);
      if (match?.[1]) cliRelative = match[1];
    } catch {
      /* se usa la ruta clásica */
    }
    const cli = path.join(appDir, cliRelative);
    if (!fs.existsSync(exe) || !fs.existsSync(cli)) continue;
    let version: string | null = null;
    try {
      const pkg = path.join(path.dirname(path.dirname(cli)), 'package.json');
      version = (JSON.parse(fs.readFileSync(pkg, 'utf8')) as { version?: string }).version ?? null;
    } catch {
      /* versión desconocida */
    }
    cached = { exe, cli, version };
    break;
  }
  return cached;
}

export function vscodeInfo(): VSCodeInfo {
  const vs = findVSCode();
  return { available: vs !== null, version: vs?.version ?? null };
}

/**
 * Abre la carpeta en VS Code. Si ya está abierta en una ventana, VS Code la reutiliza (sin ventanas
 * repetidas). Con `file`, abre además ese archivo en la línea indicada.
 */
export function openInVSCode(folder: string, file?: string, line?: number): void {
  const vs = findVSCode();
  if (!vs) throw new Error('No se encontró Visual Studio Code (comando "code").');
  const args = [vs.cli, folder];
  if (file) args.push('--goto', line ? `${file}:${line}` : file);
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  spawn(vs.exe, args, { env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

export function openInExplorer(target: string, select = false): void {
  // Las rutas de Windows no pueden contener comillas: el argumento literal es seguro.
  const args = select ? [`/select,"${target}"`] : [`"${target}"`];
  spawn('explorer.exe', args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
}

let picking: Promise<string | null> | null = null;

/** Muestra el selector de carpetas de Windows en el escritorio del usuario y devuelve la elegida. */
export function pickFolder(initial?: string): Promise<string | null> {
  if (picking) return picking;
  const script = [
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; WindowState = "Minimized" }',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$d.Description = "Selecciona la carpeta del proyecto"',
    '$d.ShowNewFolderButton = $true',
    initial && fs.existsSync(initial) ? `$d.SelectedPath = '${initial.replace(/'/g, "''")}'` : '',
    'if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }',
    '$owner.Dispose()',
  ].join('; ');
  picking = new Promise<string | null>((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    const timer = setTimeout(() => child.kill(), 10 * 60_000);
    child.on('close', () => {
      clearTimeout(timer);
      picking = null;
      resolve(out.trim() || null);
    });
    child.on('error', () => {
      clearTimeout(timer);
      picking = null;
      resolve(null);
    });
  });
  return picking;
}
