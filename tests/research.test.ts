import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { saveBusiness } from '../app/business/crm.ts';
import { researchPrompt, startResearch } from '../app/business/research.ts';
import { getRow } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { createProject, getProject } from '../app/workspace/projects.ts';
import { createConversation, postUserMessage } from '../app/workspace/conversations.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { buildArgs, type AgentRunner } from '../app/core/ai/adapters.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

test('la instrucción de investigación exige separar hechos, estimaciones e hipótesis, con fuentes y sin inventar', () => {
  const p = researchPrompt('idea', 'mantenimiento web para clínicas', 'Tengo S/ 500', '2026-12-05');
  for (const must of ['informe.md', 'HECHO', 'ESTIMACIÓN', 'HIPÓTESIS', 'sin dato verificable', 'No inviertas', 'no contactes a nadie', 'fecha de consulta (2026-12-05)', 'Legalidad', 'Rentabilidad estimada', 'Tengo S/ 500']) {
    assert.ok(p.includes(must), `falta «${must}»`);
  }
  assert.match(researchPrompt('company', 'Agencia X', ''), /Precios públicos/);
});

test('búsqueda web: solo Claude en proyectos de investigación (autorizado por el usuario); nunca descarga páginas', async () => {
  assert.deepEqual(
    buildArgs({ agent: 'claude', cwd: '.', prompt: 'x', access: 'write', webSearch: true }).args.filter((a) => /Tools|WebSearch|WebFetch|restricted/.test(a)),
    ['--restricted', '--allowedTools', 'WebSearch'],
  );
  assert.ok(!buildArgs({ agent: 'claude', cwd: '.', prompt: 'x', access: 'write' }).args.includes('WebSearch'));

  const dir = makeTempDir('research-ws');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const seen: { kind: string; webSearch: boolean }[] = [];
  const runner: AgentRunner = async (req) => {
    seen.push({ kind: req.cwd.includes('Investigaci') ? 'research' : 'other', webSearch: Boolean(req.webSearch) });
    return { ok: true, text: 'ok', sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null };
  };
  const att = path.join(dir, 'adjuntos');
  startResearch(db, { topic: 'Webs para dentistas', kind: 'idea' }, att);
  const other = createProject(db, { name: 'Web normal', kind: 'software', createFolder: true });
  postUserMessage(db, createConversation(db, other.id).id, { content: 'hola', agent: 'claude' }, att);
  const worker = new ReplyWorker(db, { attachmentsDir: att, runner });
  await worker.tick();
  await worker.tick();
  assert.deepEqual(seen.sort((a, b) => a.kind.localeCompare(b.kind)), [
    { kind: 'other', webSearch: false },
    { kind: 'research', webSearch: true },
  ]);
  db.close();
});

test('empezar una investigación: proyecto propio con carpeta, IA autónoma solo en esa carpeta y encargo en el chat', () => {
  const dir = makeTempDir('research');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const b = saveBusiness(db, { name: 'Agencia web', description: 'Webs para pymes' });
  const r = startResearch(db, { topic: 'Webs para dentistas en Lima', kind: 'market', context: 'Solo trabajo de noche', businessId: b.id }, path.join(dir, 'adjuntos'));
  const p = getProject(db, r.project.id);
  assert.equal(p.kind, 'research');
  assert.equal(p.supervisionMode, 'autonomous');
  assert.ok(p.path && fs.existsSync(p.path));
  assert.match(p.name, /^Investigación: Webs para dentistas en Lima/);
  const msg = getRow<{ content: string; meta: string | null }>(db, "SELECT content, meta FROM messages WHERE role = 'user' AND conversation_id = ?", r.conversationId);
  assert.match(msg!.content, /Es para mi negocio «Agencia web»: Webs para pymes/);
  assert.match(msg!.content, /Solo trabajo de noche/);
  assert.ok(getRow(db, "SELECT 1 FROM tasks WHERE kind = 'chat.reply' AND status = 'pending'"), 'la IA tiene el encargo en cola');
  assert.throws(() => startResearch(db, { topic: 'ab', kind: 'idea' }, dir), /Describe/);
  db.close();
});
