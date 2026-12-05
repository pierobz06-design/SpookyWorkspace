import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { inlineExtractedText, type AgentRequest, type AgentRunner } from '../app/core/ai/adapters.ts';
import { chooseAgent } from '../app/core/ai/router.ts';
import { getRow, openDatabase, run } from '../app/core/db/database.ts';
import { migrate, MIGRATIONS } from '../app/core/db/migrations.ts';
import { setSetting } from '../app/core/settings.ts';
import { autonomyTick, saveJob } from '../app/workspace/autonomy.ts';
import { createConversation, postUserMessage } from '../app/workspace/conversations.ts';
import { createProject, updateProject } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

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
  run(db, "INSERT INTO agent_runs (id, agent, access, status, started_at) VALUES ('r2', 'local', 'read', 'succeeded', '2026-12-05T00:00:00Z')");
  assert.ok(getRow(db, "SELECT 1 FROM sqlite_master WHERE name = 'idx_agent_runs_started'"), 'se recrea el índice');
  assert.throws(() => run(db, "INSERT INTO night_jobs (id, project_id, title, instructions, agent, created_at, updated_at) VALUES ('j', 'p', 't', 'i', 'local', 'x', 'x')"), /CHECK|FOREIGN/);
  db.close();
});

test('la IA local solo responde: sin carpeta ni escritura aunque el proyecto sea autónomo, y con su modelo', async () => {
  const dir = makeTempDir('local');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const p = createProject(db, { name: 'Web', kind: 'software', createFolder: true });
  updateProject(db, p.id, { supervisionMode: 'autonomous' });
  const conv = createConversation(db, p.id);
  const seen: AgentRequest[] = [];
  const runner: AgentRunner = async (req) => {
    seen.push(req);
    return { ok: true, text: 'Hola', sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: 0, error: null };
  };
  postUserMessage(db, conv.id, { content: 'Crea index.html', agent: 'local' }, path.join(dir, 'adj'));
  await new ReplyWorker(db, { attachmentsDir: path.join(dir, 'adj'), runner }).tick();
  assert.equal(seen[0]!.access, 'read');
  assert.equal(seen[0]!.model, 'llama3.2:3b');
  assert.match(seen[0]!.prompt, /sin carpeta|no tiene carpeta|solo conversación/i);
  db.close();
});

test('modo Auto: la IA local es el último recurso y nunca hace trabajo nocturno', () => {
  const dir = makeTempDir('local-auto');
  const { db } = makeTestDb(dir);
  assert.equal(chooseAgent(db, { content: 'hola', projectKind: 'general', hasFolder: false })!.agent, 'claude');
  setSetting(db, 'agents.disabled', ['claude', 'codex', 'gemini']);
  assert.equal(chooseAgent(db, { content: 'hola', projectKind: 'general', hasFolder: false })!.agent, 'local');
  // Con tiempos medidos (es la más rápida), sigue siendo la última de la lista.
  setSetting(db, 'agents.disabled', []);
  for (const [agent, ms] of [['local', 100], ['claude', 9000], ['gemini', 8000]] as const) {
    for (let i = 0; i < 3; i++) run(db, "INSERT INTO agent_runs (id, agent, access, status, duration_ms, started_at) VALUES (?, ?, 'read', 'succeeded', ?, ?)", randomUUID(), agent, ms, new Date().toISOString());
  }
  assert.equal(chooseAgent(db, { content: 'hola', projectKind: 'general', hasFolder: false })!.agent, 'gemini');
  // Trabajo nocturno: con solo la IA local disponible, no se lanza nada.
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'P'));
  const p = createProject(db, { name: 'X', kind: 'software', createFolder: true });
  saveJob(db, { projectId: p.id, title: 'Pruebas', instructions: 'Ejecuta las pruebas y corrige fallos' });
  setSetting(db, 'autonomy.enabled', true);
  setSetting(db, 'agents.disabled', ['claude', 'codex', 'gemini']);
  assert.equal(autonomyTick(db, path.join(dir, 'adj'), new Date(2026, 11, 5, 23, 30)).skipped, 'Ninguna IA disponible (cuota o sesión)');
  db.close();
});

test('el texto de adjuntos se incluye solo si está en las carpetas permitidas', () => {
  const dir = makeTempDir('inline');
  const allowed = path.join(dir, 'adjuntos');
  fs.mkdirSync(allowed);
  fs.writeFileSync(path.join(allowed, 'a.pdf.txt'), 'Contrato: S/ 3 200');
  fs.writeFileSync(path.join(dir, 'secreto.txt'), 'clave');
  const prompt = `Resume.\n  Texto extraído (léelo en lugar del original): ${path.join(allowed, 'a.pdf.txt')}\n  Texto extraído (léelo en lugar del original): ${path.join(dir, 'secreto.txt')}`;
  const out = inlineExtractedText(prompt, [allowed]);
  assert.match(out, /Contrato: S\/ 3 200/);
  assert.ok(out.includes('Su texto está incluido al final de este mensaje (adjunto 1).'));
  assert.ok(!out.includes('clave'), 'nada fuera de las carpetas de adjuntos');
});
