import { createHash } from 'node:crypto';
import { getRows, run, transaction, type Db } from './database.ts';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

/**
 * Migraciones versionadas. REGLA: nunca editar una migración ya aplicada;
 * para cambiar el esquema se añade una nueva. El checksum detecta ediciones.
 * La base se crea VACÍA: solo estructura, sin datos de ejemplo (§57).
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'fundamentos',
    sql: `
CREATE TABLE settings (
  key        TEXT PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 100),
  value      TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE authorized_roots (
  id         TEXT PRIMARY KEY,
  path       TEXT NOT NULL,
  path_key   TEXT NOT NULL UNIQUE,
  purpose    TEXT NOT NULL CHECK (length(purpose) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL,
  revoked_at TEXT
) STRICT;

CREATE TABLE audit_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  actor   TEXT NOT NULL,
  action  TEXT NOT NULL,
  target  TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'denied', 'error')),
  details TEXT CHECK (details IS NULL OR json_valid(details))
) STRICT;
CREATE INDEX idx_audit_at ON audit_log(at);
CREATE INDEX idx_audit_action ON audit_log(action, at);
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit_log es de solo inserción'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit_log es de solo inserción'); END;

CREATE TABLE tasks (
  id               TEXT PRIMARY KEY,
  idempotency_key  TEXT NOT NULL UNIQUE,
  kind             TEXT NOT NULL,
  payload          TEXT NOT NULL CHECK (json_valid(payload)),
  status           TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'cancelled', 'needs_review')),
  priority         INTEGER NOT NULL DEFAULT 0,
  resume_policy    TEXT NOT NULL CHECK (resume_policy IN ('retry', 'verify')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL CHECK (max_attempts BETWEEN 1 AND 20),
  next_run_at      TEXT NOT NULL,
  lease_owner      TEXT,
  lease_expires_at TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
  last_error       TEXT,
  result           TEXT CHECK (result IS NULL OR json_valid(result)),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  finished_at      TEXT
) STRICT;
CREATE INDEX idx_tasks_ready ON tasks(status, next_run_at, priority);
CREATE INDEX idx_tasks_lease ON tasks(status, lease_expires_at);

CREATE TABLE task_checkpoints (
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  data       TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, seq)
) STRICT;

CREATE VIRTUAL TABLE search_index USING fts5(
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  title,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
`,
  },
];

export class MigrationError extends Error {
  override name = 'MigrationError';
}

function checksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

function ensureTable(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT`);
}

interface AppliedRow {
  version: number;
  name: string;
  checksum: string;
}

/** Comprueba que las migraciones aplicadas coinciden con las del código. */
function verifyApplied(db: Db, migrations: readonly Migration[]): Set<number> {
  const applied = getRows<AppliedRow>(db, 'SELECT version, name, checksum FROM schema_migrations ORDER BY version');
  const known = new Map(migrations.map((m) => [m.version, m]));
  for (const row of applied) {
    const m = known.get(row.version);
    if (!m) {
      throw new MigrationError(
        `La base de datos tiene la migración ${row.version} (${row.name}) que esta versión de la aplicación no conoce. ` +
          'Probablemente fue creada por una versión más nueva; no se modificará.',
      );
    }
    if (checksum(m.sql) !== row.checksum) {
      throw new MigrationError(`La migración ${row.version} (${row.name}) fue modificada después de aplicarse.`);
    }
  }
  return new Set(applied.map((r) => r.version));
}

export function pendingMigrations(db: Db, migrations: readonly Migration[] = MIGRATIONS): Migration[] {
  ensureTable(db);
  const applied = verifyApplied(db, migrations);
  return [...migrations].sort((a, b) => a.version - b.version).filter((m) => !applied.has(m.version));
}

export function schemaVersion(db: Db): number {
  ensureTable(db);
  const row = getRows<{ v: number | null }>(db, 'SELECT max(version) AS v FROM schema_migrations')[0];
  return row?.v ?? 0;
}

/** Aplica las migraciones pendientes, cada una en su propia transacción. */
export function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): number[] {
  const pending = pendingMigrations(db, migrations);
  for (const m of pending) {
    transaction(db, () => {
      db.exec(m.sql);
      run(
        db,
        'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
        m.version,
        m.name,
        checksum(m.sql),
        new Date().toISOString(),
      );
    });
  }
  return pending.map((m) => m.version);
}
