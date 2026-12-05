import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { getRow, run } from '../app/core/db/database.ts';
import { analyzeSystem, maintainDatabase, maybeAutoMaintain } from '../app/core/optimize.ts';
import { audit } from '../app/core/security/audit.ts';
import { getSetting, setSetting } from '../app/core/settings.ts';
import { createConversation } from '../app/workspace/conversations.ts';
import { createProject } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const NOW = new Date('2026-12-05T15:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

test('base nueva: ninguna sugerencia inventada', () => {
  const { db } = makeTestDb(makeTempDir('opt'));
  assert.deepEqual(analyzeSystem(db, NOW), []);
  db.close();
});

test('detecta fallos repetidos con su causa, respuestas poco útiles y presupuesto corto (con evidencia)', () => {
  const dir = makeTempDir('opt2');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const p = createProject(db, { name: 'P', kind: 'general', createFolder: false });
  const conv = createConversation(db, p.id);
  // Codex: 3 de 6 fallan por sesión → aviso con consejo concreto. Gemini: 4 respuestas (muestra pequeña) → nada.
  for (let i = 0; i < 6; i++) run(db, "INSERT INTO agent_runs (id, project_id, agent, access, status, error_kind, duration_ms, started_at) VALUES (?, ?, 'codex', 'read', ?, ?, 1000, ?)", randomUUID(), p.id, i < 3 ? 'failed' : 'succeeded', i < 3 ? 'auth' : null, ago(2));
  for (let i = 0; i < 4; i++) run(db, "INSERT INTO agent_runs (id, project_id, agent, access, status, error_kind, duration_ms, started_at) VALUES (?, ?, 'gemini', 'read', 'failed', 'quota', 1000, ?)", randomUUID(), p.id, ago(1));
  // Claude: 3 de 5 valoraciones «No útil».
  for (let i = 0; i < 5; i++) {
    const id = randomUUID();
    run(db, "INSERT INTO messages (id, conversation_id, role, content, author, created_at) VALUES (?, ?, 'assistant', 'x', 'Claude', ?)", id, conv.id, ago(1));
    run(db, 'INSERT INTO message_feedback (message_id, rating, created_at) VALUES (?, ?, ?)', id, i < 3 ? -1 : 1, ago(1));
  }
  for (let i = 0; i < 3; i++) audit(db, { actor: 'usuario', action: 'budget.extend', outcome: 'ok' });
  const f = analyzeSystem(db, new Date());
  const byId = Object.fromEntries(f.map((x) => [x.id, x]));
  assert.match(byId['ia-fallos-codex']!.evidence, /3 de 6 respuestas fallaron.*auth/);
  assert.match(byId['ia-fallos-codex']!.suggestion, /iniciar sesión/);
  assert.equal(byId['ia-fallos-gemini'], undefined, 'con menos de 5 casos no se saca conclusión');
  assert.match(byId['ia-utilidad-claude']!.evidence, /3 de 5/);
  assert.match(byId['presupuesto-corto']!.suggestion, /Es tu decisión: no se cambia solo/);
  assert.equal(getSetting(db, 'budget.dailyRuns'), 60, 'el presupuesto no se tocó');
  assert.ok(f.every((x) => x.action === undefined || x.action === 'db.maintain'), 'la única acción automática es el mantenimiento de la base');
  db.close();
});

test('mantenimiento: copia previa, auditado, semanal y nunca con una IA trabajando', () => {
  const dir = makeTempDir('opt3');
  const { db } = makeTestDb(dir);
  const backups = path.join(dir, 'backups');
  const r = maintainDatabase(db, backups, { vacuum: true, now: NOW });
  assert.ok(fs.existsSync(path.join(backups, r.backup)), 'existe la copia para volver atrás');
  assert.equal(getSetting(db, 'maintenance.lastRun'), NOW.toISOString());
  assert.ok(getRow(db, "SELECT 1 FROM audit_log WHERE action = 'db.maintain'"));
  assert.equal(maybeAutoMaintain(db, backups, new Date(NOW.getTime() + 3 * 86_400_000)), false, 'menos de una semana');
  run(db, "INSERT INTO agent_runs (id, agent, access, status, started_at) VALUES (?, 'claude', 'write', 'running', ?)", randomUUID(), NOW.toISOString());
  assert.equal(maybeAutoMaintain(db, backups, new Date(NOW.getTime() + 8 * 86_400_000)), false, 'hay una IA trabajando');
  run(db, "UPDATE agent_runs SET status = 'succeeded'");
  assert.equal(maybeAutoMaintain(db, backups, new Date(NOW.getTime() + 8 * 86_400_000)), true);
  db.close();
});
