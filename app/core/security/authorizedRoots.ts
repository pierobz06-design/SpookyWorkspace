import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getRow, getRows, run, type Db } from '../db/database.ts';
import { audit } from './audit.ts';
import { assertSafeSyntax, isWithin, PathAccessError, PathGuard } from './pathGuard.ts';

/**
 * Registro de carpetas que el usuario autoriza expresamente (§3, §32).
 * Nunca se autoriza un disco completo ni carpetas del sistema (§53: sin acceso ilimitado a C).
 */

export interface AuthorizedRoot {
  id: string;
  path: string;
  purpose: string;
  createdAt: string;
}

function pathKey(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p;
}

function forbiddenLocations(): string[] {
  const env = process.env;
  const list = [env['SystemRoot'] ?? 'C:\\Windows', env['ProgramFiles'], env['ProgramFiles(x86)'], env['ProgramData']];
  return list.filter((p): p is string => typeof p === 'string' && p.length > 0).map((p) => path.resolve(p));
}

/** Explica por qué una carpeta no puede autorizarse, o null si es aceptable. */
export function rootRejectionReason(candidate: string): string | null {
  const resolved = path.resolve(candidate);
  if (path.parse(resolved).root === resolved || path.dirname(resolved) === resolved) {
    return 'No se puede autorizar un disco completo.';
  }
  for (const forbidden of forbiddenLocations()) {
    if (isWithin(forbidden, resolved)) return 'No se pueden autorizar carpetas del sistema ni de programas instalados.';
  }
  const home = os.homedir();
  if (pathKey(resolved) === pathKey(path.resolve(home))) return 'Autoriza una subcarpeta concreta, no toda la carpeta de usuario.';
  if (isWithin(path.join(home, 'AppData'), resolved)) return 'No se pueden autorizar carpetas de configuración de aplicaciones (AppData).';
  return null;
}

export function listRoots(db: Db): AuthorizedRoot[] {
  return getRows<{ id: string; path: string; purpose: string; created_at: string }>(
    db,
    'SELECT id, path, purpose, created_at FROM authorized_roots WHERE revoked_at IS NULL ORDER BY created_at',
  ).map((r) => ({ id: r.id, path: r.path, purpose: r.purpose, createdAt: r.created_at }));
}

export function addRoot(db: Db, candidate: string, purpose: string, actor = 'usuario'): AuthorizedRoot {
  assertSafeSyntax(candidate);
  if (!path.isAbsolute(candidate)) throw new PathAccessError('invalid', 'La carpeta debe indicarse con ruta completa.');
  const resolved = path.resolve(candidate);
  const reason = rootRejectionReason(resolved);
  if (reason) {
    audit(db, { actor, action: 'roots.add', target: resolved, outcome: 'denied', details: { reason } });
    throw new PathAccessError('outside_roots', reason);
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new PathAccessError('invalid', 'La carpeta no existe.');
  }
  // La ruta real también debe ser aceptable (evita autorizar un junction que apunte a C:\Windows).
  const realReason = rootRejectionReason(fs.realpathSync.native(resolved));
  if (realReason) {
    audit(db, { actor, action: 'roots.add', target: resolved, outcome: 'denied', details: { reason: realReason } });
    throw new PathAccessError('link_escape', realReason);
  }

  const key = pathKey(resolved);
  const existing = getRow<{ id: string; revoked_at: string | null }>(db, 'SELECT id, revoked_at FROM authorized_roots WHERE path_key = ?', key);
  const now = new Date().toISOString();
  let id: string;
  if (existing) {
    id = existing.id;
    run(db, 'UPDATE authorized_roots SET revoked_at = NULL, purpose = ?, path = ? WHERE id = ?', purpose, resolved, id);
  } else {
    id = randomUUID();
    run(db, 'INSERT INTO authorized_roots (id, path, path_key, purpose, created_at) VALUES (?, ?, ?, ?, ?)', id, resolved, key, purpose, now);
  }
  audit(db, { actor, action: 'roots.add', target: resolved, outcome: 'ok', details: { purpose } });
  return { id, path: resolved, purpose, createdAt: now };
}

export function revokeRoot(db: Db, id: string, actor = 'usuario'): boolean {
  const { changes } = run(db, 'UPDATE authorized_roots SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', new Date().toISOString(), id);
  audit(db, { actor, action: 'roots.revoke', target: id, outcome: changes ? 'ok' : 'error' });
  return changes > 0;
}

/** Guardián construido con las carpetas autorizadas vigentes (las que ya no existen se ignoran). */
export function guardFromDb(db: Db): PathGuard {
  return new PathGuard(listRoots(db).map((r) => r.path).filter((p) => fs.existsSync(p)));
}
