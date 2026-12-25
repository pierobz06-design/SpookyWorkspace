import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { getRow, getRows, openDatabase, run } from '../app/core/db/database.ts';
import { migrate, MIGRATIONS } from '../app/core/db/migrations.ts';
import { getSetting } from '../app/core/settings.ts';
import { cleanupTemp, makeTempDir } from './helpers.ts';

after(cleanupTemp);

test('la migración 16 conserva las ejecuciones, sesiones y cuotas anteriores', () => {
  const dir = makeTempDir('mig16');
  const db = openDatabase(path.join(dir, 'x.db'));
  migrate(db, MIGRATIONS.filter((m) => m.version < 16));
  run(db, "INSERT INTO agent_runs (id, agent, access, status, duration_ms, started_at) VALUES ('r1', 'claude', 'read', 'succeeded', 1200, '2026-12-01T00:00:00Z')");
  run(db, "INSERT INTO agent_quota (agent, data, updated_at) VALUES ('gemini', '{}', '2026-12-01')");
  run(db, "INSERT INTO agent_health (agent, failures, updated_at) VALUES ('codex', 2, '2026-12-01')");
  migrate(db);
  assert.equal(getRow<{ duration_ms: number }>(db, "SELECT duration_ms FROM agent_runs WHERE id = 'r1'")!.duration_ms, 1200);
  assert.ok(getRow(db, "SELECT 1 FROM agent_quota WHERE agent = 'gemini'"));
  assert.equal(getRow<{ failures: number }>(db, "SELECT failures FROM agent_health WHERE agent = 'codex'")!.failures, 2);
  assert.ok(getRow(db, "SELECT 1 FROM sqlite_master WHERE name = 'idx_agent_runs_started'"), 'se recrea el índice');
  assert.throws(() => run(db, "INSERT INTO night_jobs (id, project_id, title, instructions, agent, created_at, updated_at) VALUES ('j', 'p', 't', 'i', 'local', 'x', 'x')"), /CHECK|FOREIGN/);
  db.close();
});

test('la migración 18 pasa a Gemini lo pendiente de la IA local y conserva el resto', () => {
  const db = openDatabase(path.join(makeTempDir('mig18'), 'x.db'));
  migrate(db, MIGRATIONS.filter((m) => m.version < 18));
  const t = '2026-12-01T00:00:00Z';
  const setting = (key: string, value: unknown) => run(db, 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)', key, JSON.stringify(value), t);
  setting('agents.default', 'local');
  setting('agents.disabled', ['codex', 'local']);
  setting('agents.localModel', 'llama3.2:3b');
  const task = (id: string, status: string, payload: unknown) =>
    run(db, "INSERT INTO tasks (id, idempotency_key, kind, payload, status, resume_policy, max_attempts, next_run_at, created_at, updated_at) VALUES (?, ?, 'chat.reply', ?, ?, 'retry', 3, ?, ?, ?)", id, id, JSON.stringify(payload), status, t, t, t);
  task('t1', 'pending', { agent: 'local' });
  task('t2', 'pending', { agent: 'claude', failoverFrom: ['local', 'codex'] });
  task('t3', 'succeeded', { agent: 'local' });
  task('t4', 'pending', null);
  for (const agent of ['local', 'claude']) {
    run(db, "INSERT INTO agent_runs (id, agent, access, status, started_at) VALUES (?, ?, 'read', 'succeeded', ?)", agent, agent, t);
    run(db, "INSERT INTO agent_quota (agent, data, updated_at) VALUES (?, '{}', ?)", agent, t);
  }
  migrate(db);
  assert.equal(getSetting(db, 'agents.default'), 'gemini');
  assert.deepEqual(getSetting(db, 'agents.disabled'), ['codex'], 'lo que el usuario desactivó sigue desactivado');
  assert.equal(getRow(db, "SELECT 1 FROM settings WHERE key = 'agents.localModel'"), undefined);
  const payload = (id: string) => JSON.parse(getRow<{ payload: string }>(db, 'SELECT payload FROM tasks WHERE id = ?', id)!.payload) as unknown;
  assert.deepEqual(payload('t1'), { agent: 'gemini' });
  assert.deepEqual(payload('t2'), { agent: 'claude', failoverFrom: ['codex'] });
  assert.deepEqual(payload('t3'), { agent: 'local' }, 'lo terminado no se reescribe');
  assert.equal(payload('t4'), null);
  assert.deepEqual(getRows<{ agent: string }>(db, 'SELECT agent FROM agent_runs').map((r) => r.agent), ['claude']);
  assert.deepEqual(getRows<{ agent: string }>(db, 'SELECT agent FROM agent_quota').map((r) => r.agent), ['claude']);
  db.close();
});
