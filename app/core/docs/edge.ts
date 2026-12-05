import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * PDF y capturas reales con el Microsoft Edge ya instalado (modo sin ventana).
 * Perfil temporal propio, sin extensiones ni sincronización; se borra al terminar.
 */

const CANDIDATES = [
  path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
];

export function findEdge(): string | null {
  return CANDIDATES.find((p) => fs.existsSync(p)) ?? null;
}

async function runEdge(args: string[], output: string, timeoutMs: number): Promise<void> {
  const edge = findEdge();
  if (!edge) throw new Error('Microsoft Edge no está instalado: no se puede generar el PDF ni la captura.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'spooky-edge-'));
  try {
    fs.rmSync(output, { force: true });
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        edge,
        ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', `--user-data-dir=${profile}`, ...args],
        { stdio: 'ignore', windowsHide: true },
      );
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Edge tardó demasiado en generar el archivo.'));
      }, timeoutMs);
      child.once('error', (e) => (clearTimeout(timer), reject(e)));
      child.once('exit', () => (clearTimeout(timer), resolve()));
    });
    // Edge puede terminar el proceso principal un instante antes de cerrar el archivo.
    for (let i = 0; i < 40 && !(fs.existsSync(output) && fs.statSync(output).size > 0); i++) await new Promise((r) => setTimeout(r, 100));
    if (!fs.existsSync(output) || fs.statSync(output).size === 0) throw new Error('Edge no generó el archivo.');
  } finally {
    removeLater(profile);
  }
}

/** Los procesos auxiliares de Edge sueltan el perfil unos segundos después: se borra sin bloquear. */
function removeLater(dir: string, attempt = 0): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    if (attempt < 10) setTimeout(() => removeLater(dir, attempt + 1), 1000).unref();
  }
}

/** HTML autocontenido → PDF (A4, sin encabezados del navegador). */
export async function htmlToPdf(html: string, output: string, timeoutMs = 60_000): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spooky-pdf-'));
  try {
    const file = path.join(dir, 'documento.html');
    fs.writeFileSync(file, html, 'utf8');
    await runEdge(['--no-pdf-header-footer', `--print-to-pdf=${output}`, `file:///${file.replace(/\\/g, '/')}`], output, timeoutMs);
  } finally {
    removeLater(dir);
  }
}

/** Solo direcciones locales: las capturas son de la demo propia, nunca de sitios de terceros. */
export function isLocalUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Captura real (PNG) de una página local, p. ej. la demo en ejecución. */
export async function screenshot(url: string, output: string, size = { width: 1440, height: 900 }, timeoutMs = 45_000): Promise<void> {
  if (!isLocalUrl(url)) throw new Error('Solo se capturan direcciones locales (localhost).');
  await runEdge([`--screenshot=${output}`, `--window-size=${size.width},${size.height}`, '--hide-scrollbars', '--virtual-time-budget=4000', url], output, timeoutMs);
}
