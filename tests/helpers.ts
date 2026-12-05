import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, ROOT_DIR, type AppConfig } from '../app/core/config.ts';
import { openDatabase, type Db } from '../app/core/db/database.ts';
import { migrate } from '../app/core/db/migrations.ts';

/** Raíz temporal de este proceso de pruebas, dentro de C:\SpookyWorkspace\tmp\tests (nunca data/). */
const TEMP_ROOT = path.join(ROOT_DIR, 'tmp', 'tests', `run-${process.pid}-${randomUUID().slice(0, 6)}`);

export function makeTempDir(prefix = 't'): string {
  const dir = path.join(TEMP_ROOT, `${prefix}-${randomUUID().slice(0, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function removeDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

/**
 * Borra todas las carpetas temporales creadas por este archivo de pruebas. Windows puede mantener
 * un archivo bloqueado unos instantes (Edge, antivirus): se reintenta y, si persiste, solo se avisa,
 * porque tmp/ es desechable y no debe hacer fallar las pruebas.
 */
export async function cleanupTemp(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    try {
      removeDir(TEMP_ROOT);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  console.warn(`Aviso: no se pudo borrar ${TEMP_ROOT} (archivo bloqueado). Se puede borrar a mano.`);
}

export function testConfig(baseDir: string): AppConfig {
  return loadConfig({ argv: ['--env=test'], env: {}, baseDir });
}

/** Base de pruebas migrada en una carpeta temporal. */
export function makeTestDb(dir: string): { db: Db; file: string } {
  const file = path.join(dir, 'test.db');
  const db = openDatabase(file);
  migrate(db);
  return { db, file };
}

/** Reloj controlable para probar esperas y caducidades sin dormir. */
export function fakeClock(start = '2026-01-01T10:00:00.000Z') {
  let t = new Date(start).getTime();
  return {
    now: () => new Date(t),
    advance: (ms: number) => {
      t += ms;
    },
  };
}
