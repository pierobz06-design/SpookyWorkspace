import fs from 'node:fs';
import path from 'node:path';
import { getRow, openDatabase, type Db } from './database.ts';

export interface BackupInfo {
  readonly file: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
}

const BACKUP_PATTERN = /^spooky-\d{8}-\d{6}-\d{3}(-[a-z0-9-]{1,40})?\.db$/;

export class BackupError extends Error {
  override name = 'BackupError';
}

function stamp(date: Date): string {
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return (
    `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-` +
    `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}-${p(date.getMilliseconds(), 3)}`
  );
}

function sanitizeLabel(label: string | undefined): string {
  if (!label) return '';
  const clean = label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return clean ? `-${clean}` : '';
}

/** Comprueba que el archivo es una base SQLite íntegra y creada por esta aplicación. */
export function verifyBackup(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  let db: Db | undefined;
  try {
    db = openDatabase(file, { readOnly: true });
    const integrity = getRow<{ integrity_check: string }>(db, 'PRAGMA integrity_check');
    if (integrity?.integrity_check !== 'ok') return false;
    const t = getRow<{ n: number }>(db, "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'");
    return t?.n === 1;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export function listBackups(backupsDir: string): BackupInfo[] {
  if (!fs.existsSync(backupsDir)) return [];
  return fs
    .readdirSync(backupsDir)
    .filter((n) => BACKUP_PATTERN.test(n))
    .map((name) => {
      const file = path.join(backupsDir, name);
      const st = fs.statSync(file);
      return { file, name, sizeBytes: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

export interface CreateBackupOptions {
  label?: string;
  /** Cuántas copias conservar; las más antiguas se eliminan. Por defecto, todas. */
  retention?: number;
  now?: Date;
}

/**
 * Copia consistente en caliente con `VACUUM INTO` (funciona aunque la app esté en uso).
 * La copia se verifica antes de darla por buena.
 */
export function createBackup(db: Db, backupsDir: string, options: CreateBackupOptions = {}): BackupInfo {
  fs.mkdirSync(backupsDir, { recursive: true });
  const name = `spooky-${stamp(options.now ?? new Date())}${sanitizeLabel(options.label)}.db`;
  const file = path.join(backupsDir, name);
  if (fs.existsSync(file)) throw new BackupError(`Ya existe una copia con el nombre ${name}`);

  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  if (!verifyBackup(file)) {
    fs.rmSync(file, { force: true });
    throw new BackupError('La copia creada no superó la verificación de integridad y se descartó.');
  }
  if (options.retention !== undefined) pruneBackups(backupsDir, options.retention);
  const st = fs.statSync(file);
  return { file, name, sizeBytes: st.size, createdAt: st.mtime.toISOString() };
}

/** Elimina solo copias propias (por patrón de nombre) más allá de la retención. */
export function pruneBackups(backupsDir: string, retention: number): string[] {
  if (!Number.isInteger(retention) || retention < 1) throw new BackupError('La retención debe ser al menos 1.');
  const removed: string[] = [];
  for (const b of listBackups(backupsDir).slice(retention)) {
    fs.rmSync(b.file);
    removed.push(b.name);
  }
  return removed;
}

export interface RestoreOptions {
  dbPath: string;
  backupFile: string;
  backupsDir: string;
}

/**
 * Restaura una copia. La base debe estar CERRADA (servidor detenido).
 * Antes de sustituirla se guarda una copia de seguridad del estado actual.
 */
export function restoreBackup(options: RestoreOptions): { safetyBackup: BackupInfo | null } {
  const { dbPath, backupFile, backupsDir } = options;
  if (!verifyBackup(backupFile)) throw new BackupError('La copia indicada no existe, está dañada o no pertenece a SpookyWorkspace.');

  let safetyBackup: BackupInfo | null = null;
  if (fs.existsSync(dbPath)) {
    const current = openDatabase(dbPath);
    try {
      safetyBackup = createBackup(current, backupsDir, { label: 'antes-de-restaurar' });
    } finally {
      current.close();
    }
  }

  const staging = `${dbPath}.restaurando`;
  fs.copyFileSync(backupFile, staging);
  for (const suffix of ['-wal', '-shm']) fs.rmSync(`${dbPath}${suffix}`, { force: true });
  fs.renameSync(staging, dbPath);

  if (!verifyBackup(dbPath)) throw new BackupError('La restauración no superó la verificación final.');
  return { safetyBackup };
}
