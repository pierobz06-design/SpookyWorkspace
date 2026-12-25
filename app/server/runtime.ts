import fs from 'node:fs';
import path from 'node:path';

/**
 * Archivo de ejecución: indica que el servidor está activo (pid, puerto y token de sesión).
 * Sirve para no arrancar dos instancias y para que el acceso directo (Fase 2) abra la sesión.
 * Contiene el token local: vive en data/ (excluida de Git) y se borra al cerrar.
 */
export interface RuntimeInfo {
  pid: number;
  port: number;
  token: string;
  startedAt: string;
  version: string;
}

export function runtimeFile(dataDir: string): string {
  return path.join(dataDir, 'server.json');
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function readRuntime(dataDir: string): RuntimeInfo | null {
  try {
    const info = JSON.parse(fs.readFileSync(runtimeFile(dataDir), 'utf8')) as RuntimeInfo;
    return typeof info.pid === 'number' && typeof info.port === 'number' ? info : null;
  } catch {
    return null;
  }
}

/** Devuelve la instancia activa o null (limpia archivos huérfanos de un cierre brusco). */
export function activeInstance(dataDir: string): RuntimeInfo | null {
  const info = readRuntime(dataDir);
  if (!info) return null;
  if (info.pid !== process.pid && isProcessAlive(info.pid)) return info;
  removeRuntime(dataDir, info.pid);
  return null;
}

/**
 * Tras un corte, Windows puede dar el mismo pid a otro programa: si nadie escucha en el puerto, no
 * es una instancia nuestra. Ante la duda (tarda en contestar) se considera viva.
 */
export async function isResponding(info: RuntimeInfo): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/api/health`, { signal: AbortSignal.timeout(3000) });
    return res.ok && ((await res.json()) as { status?: string }).status === 'ok';
  } catch (error) {
    return (error as Error).name === 'TimeoutError';
  }
}

export function writeRuntime(dataDir: string, info: RuntimeInfo): void {
  const file = runtimeFile(dataDir);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(info, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(temp, file);
}

/** Solo borra el archivo si pertenece al proceso indicado. */
export function removeRuntime(dataDir: string, pid = process.pid): void {
  const info = readRuntime(dataDir);
  if (info && info.pid !== pid) return;
  fs.rmSync(runtimeFile(dataDir), { force: true });
}
