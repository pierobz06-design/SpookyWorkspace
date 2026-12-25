import fs from 'node:fs';
import path from 'node:path';

/**
 * Claves de servicios que el usuario escribe en Configuración. Viven en data/<entorno>/claves.json,
 * fuera del repositorio y de las copias de la base. La interfaz solo sabe si están puestas.
 */

export const KEY_NAMES = ['googlePlaces', 'pexels'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

const fileOf = (dataDir: string) => path.join(dataDir, 'claves.json');

function readAll(dataDir: string): Partial<Record<KeyName, string>> {
  try {
    const raw = JSON.parse(fs.readFileSync(fileOf(dataDir), 'utf8').replace(/^\ufeff/, '')) as Record<string, unknown>;
    return Object.fromEntries(KEY_NAMES.flatMap((k) => (typeof raw[k] === 'string' && raw[k] ? [[k, raw[k]]] : [])));
  } catch {
    return {};
  }
}

export function getKey(dataDir: string, name: KeyName): string | null {
  return readAll(dataDir)[name] ?? null;
}

export function keyStatus(dataDir: string): Record<KeyName, boolean> {
  const keys = readAll(dataDir);
  return { googlePlaces: Boolean(keys.googlePlaces), pexels: Boolean(keys.pexels) };
}

/** null quita la clave. */
export function setKey(dataDir: string, name: KeyName, value: string | null): void {
  const keys = readAll(dataDir);
  if (value) keys[name] = value;
  else delete keys[name];
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${fileOf(dataDir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, fileOf(dataDir));
}
