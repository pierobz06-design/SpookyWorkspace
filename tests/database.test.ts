import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { getRow, getRows, openDatabase, run, transaction } from '../app/core/db/database.ts';
import { migrate, MigrationError, pendingMigrations, schemaVersion, MIGRATIONS } from '../app/core/db/migrations.ts';
import { audit, recentAudit, redact } from '../app/core/security/audit.ts';
import { indexEntity, removeEntity, search, toFtsQuery } from '../app/core/search.ts';
import { getSetting, setSetting } from '../app/core/settings.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

const dir = makeTempDir('db');
after(cleanupTemp);

test('una base nueva queda migrada, en WAL y completamente vacía (§57)', () => {
  const { db } = makeTestDb(dir);
  assert.equal(schemaVersion(db), MIGRATIONS.at(-1)!.version);
  assert.equal(getRow<{ journal_mode: string }>(db, 'PRAGMA journal_mode')?.journal_mode, 'wal');
  assert.equal(getRow<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys, 1);
  for (const table of ['settings', 'authorized_roots', 'audit_log', 'tasks', 'task_checkpoints', 'search_index']) {
    assert.equal(getRow<{ n: number }>(db, `SELECT count(*) AS n FROM ${table}`)?.n, 0, `${table} debe estar vacía`);
  }
  db.close();
});

test('migrar dos veces no hace nada la segunda vez', () => {
  const { db } = makeTestDb(makeTempDir('db2'));
  assert.deepEqual(migrate(db), []);
  db.close();
});

test('detecta una migración modificada después de aplicarse', () => {
  const { db } = makeTestDb(makeTempDir('db3'));
  const tampered = MIGRATIONS.map((m) => (m.version === 1 ? { ...m, sql: `${m.sql}\n-- cambio` } : m));
  assert.throws(() => pendingMigrations(db, tampered), MigrationError);
  db.close();
});

test('no toca una base creada por una versión más nueva', () => {
  const { db } = makeTestDb(makeTempDir('db4'));
  run(db, "INSERT INTO schema_migrations VALUES (999, 'futura', 'x', '2030-01-01')");
  assert.throws(() => migrate(db), /no conoce/);
  db.close();
});

test('una migración que falla no deja cambios a medias', () => {
  const db = openDatabase(`${makeTempDir('db5')}/x.db`);
  const broken = [{ version: 1, name: 'rota', sql: 'CREATE TABLE a (x INTEGER); CREATE TABLE a (y INTEGER);' }];
  assert.throws(() => migrate(db, broken));
  assert.equal(getRow<{ n: number }>(db, "SELECT count(*) AS n FROM sqlite_master WHERE name = 'a'")?.n, 0);
  assert.equal(schemaVersion(db), 0);
  db.close();
});

test('las transacciones anidadas deshacen solo su parte', () => {
  const { db } = makeTestDb(makeTempDir('db6'));
  transaction(db, () => {
    setSetting(db, 'backups.retention', 5);
    assert.throws(() =>
      transaction(db, () => {
        setSetting(db, 'agents.maxConcurrency', 2);
        throw new Error('fallo interno');
      }),
    );
  });
  assert.equal(getSetting(db, 'backups.retention'), 5);
  assert.equal(getSetting(db, 'agents.maxConcurrency'), 1);
  db.close();
});

test('ajustes: valores por defecto sin filas y validación al guardar', () => {
  const { db } = makeTestDb(makeTempDir('db7'));
  assert.equal(getSetting(db, 'appearance.theme'), 'system');
  assert.equal(getSetting(db, 'agents.maxConcurrency'), 1);
  assert.equal(getSetting(db, 'projects.defaultRoot'), 'C:\\SpookyProjects');
  assert.equal(getRows(db, 'SELECT * FROM settings').length, 0);
  setSetting(db, 'appearance.theme', 'mixed');
  assert.equal(getSetting(db, 'appearance.theme'), 'mixed');
  // @ts-expect-error valor fuera del esquema
  assert.throws(() => setSetting(db, 'appearance.theme', 'rosa'));
  assert.throws(() => setSetting(db, 'agents.maxConcurrency', 50));
  db.close();
});

test('auditoría: oculta secretos y no se puede modificar ni borrar', () => {
  const { db } = makeTestDb(makeTempDir('db8'));
  audit(db, { actor: 'prueba', action: 'x', outcome: 'ok', details: { apiKey: 'sk-123', nested: { password: 'p' }, ok: 'visible' } });
  const [rec] = recentAudit(db);
  assert.deepEqual(rec?.details, { apiKey: '[oculto]', nested: { password: '[oculto]' }, ok: 'visible' });
  assert.throws(() => run(db, "UPDATE audit_log SET action = 'otra'"), /solo inserción/);
  assert.throws(() => run(db, 'DELETE FROM audit_log'), /solo inserción/);
  assert.equal(redact({ Authorization: 'Bearer x' }) instanceof Object, true);
  db.close();
});

test('búsqueda global: encuentra por prefijo, ignora acentos y no admite inyección FTS', () => {
  const { db } = makeTestDb(makeTempDir('db9'));
  indexEntity(db, 'nota', '1', 'Investigación de mercado', 'Análisis de clínicas en Lima');
  indexEntity(db, 'nota', '2', 'Otra', 'Contenido sin relación');
  assert.deepEqual(search(db, 'clinica').map((h) => h.entityId), ['1']);
  assert.deepEqual(search(db, 'invest').map((h) => h.entityId), ['1']);
  assert.deepEqual(search(db, 'NEAR(" OR *'), []);
  assert.equal(toFtsQuery('   '), null);
  indexEntity(db, 'nota', '1', 'Investigación', 'cambiado'); // reindexar no duplica
  assert.equal(search(db, 'investigacion').length, 1);
  removeEntity(db, 'nota', '1');
  assert.deepEqual(search(db, 'investigacion'), []);
  db.close();
});
