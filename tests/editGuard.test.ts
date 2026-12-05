import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentResult, AgentRunner } from '../app/core/ai/adapters.ts';
import { getRow, run } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { createConversation, postUserMessage } from '../app/workspace/conversations.ts';
import { recentUserEdits, snapshotUserEdits, touchedUserEdits } from '../app/workspace/editGuard.ts';
import { addEvent, listEvents } from '../app/workspace/events.ts';
import { createProject, updateProject } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const dir = makeTempDir('guard');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Tienda', kind: 'software', createFolder: true });
  updateProject(db, project.id, { supervisionMode: 'autonomous' });
  const conv = createConversation(db, project.id);
  return { db, project, conv, root: project.path!, attachments: path.join(dir, 'adjuntos') };
}

function runner(write: (cwd: string) => void) {
  let calls = 0;
  const r: AgentRunner = async (req) => {
    calls++;
    write(req.cwd);
    return { ok: true, text: 'Listo, cambié los archivos.', sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null } satisfies AgentResult;
  };
  return { runner: r, calls: () => calls };
}

test('ediciones recientes del usuario: cuenta lo cambiado fuera de la app, no lo que escribió una IA', () => {
  const { db, project } = setup();
  const now = new Date();
  const iso = (ms: number) => new Date(now.getTime() - ms).toISOString();
  run(db, "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at, ended_at) VALUES (?, 't', ?, 'claude', 'write', 'succeeded', ?, ?)", randomUUID(), project.id, iso(20 * 60_000), iso(10 * 60_000));
  run(db, "INSERT INTO project_events (project_id, at, type, summary, details) VALUES (?, ?, 'files.changed', 'x', ?)", project.id, iso(15 * 60_000), JSON.stringify({ files: ['de-la-ia.ts'] }));
  run(db, "INSERT INTO project_events (project_id, at, type, summary, details) VALUES (?, ?, 'files.changed', 'x', ?)", project.id, iso(5 * 60_000), JSON.stringify({ files: ['mio.ts'] }));
  run(db, "INSERT INTO project_events (project_id, at, type, summary, details) VALUES (?, ?, 'files.changed', 'x', ?)", project.id, iso(3 * 60 * 60_000), JSON.stringify({ files: ['antiguo.ts'] }));
  assert.deepEqual(recentUserEdits(db, project.id, now), ['mio.ts']);
  db.close();
});

test('si la IA modifica un archivo que el usuario editó hace poco, avisa en el chat y en el historial', async () => {
  const { db, project, conv, root, attachments } = setup();
  fs.writeFileSync(path.join(root, 'precios.ts'), 'export const iva = 0.18; // mío\n');
  addEvent(db, project.id, 'files.changed', 'Cambio detectado fuera de SpookyWorkspace: precios.ts', { files: ['precios.ts'], truncated: false });
  const snap = snapshotUserEdits(db, project.id, root);
  assert.deepEqual(touchedUserEdits(root, snap), [], 'sin cambios todavía');

  const fake = runner((cwd) => {
    fs.writeFileSync(path.join(cwd, 'precios.ts'), 'export const iva = 0.18;\nexport const total = 1;\n');
    fs.writeFileSync(path.join(cwd, 'nuevo.ts'), 'x');
  });
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner: fake.runner });
  postUserMessage(db, conv.id, { content: 'Añade el total', agent: 'claude' }, attachments);
  await worker.tick();
  const reply = getRow<{ content: string; meta: string }>(db, "SELECT content, meta FROM messages WHERE role = 'assistant'");
  assert.match(reply!.content, /Aviso de SpookyWorkspace: la IA modificó archivos que editaste hace poco \(precios\.ts\)/);
  assert.deepEqual(JSON.parse(reply!.meta).userEditsTouched, ['precios.ts']);
  assert.ok(listEvents(db, project.id).some((e) => e.type === 'agent.touched_user_edits'));
  db.close();
});

test('turno por proyecto: si otra IA está escribiendo, la tarea espera sin ejecutarse', async () => {
  const { db, project, conv, attachments } = setup();
  run(db, "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at) VALUES (?, 'otra', ?, 'codex', 'write', 'running', ?)", randomUUID(), project.id, new Date().toISOString());
  const fake = runner(() => undefined);
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner: fake.runner });
  postUserMessage(db, conv.id, { content: 'Arregla el carrito', agent: 'claude' }, attachments);
  await worker.tick();
  assert.equal(fake.calls(), 0);
  const task = getRow<{ status: string; next_run_at: string }>(db, "SELECT status, next_run_at FROM tasks WHERE kind = 'chat.reply'");
  assert.equal(task!.status, 'pending');
  assert.ok(task!.next_run_at > new Date().toISOString(), 'reintenta más tarde');
  // En un proyecto en modo solo lectura (Supervisado, respuesta) no hay turno: leer no estorba.
  run(db, "UPDATE tasks SET status = 'cancelled' WHERE kind = 'chat.reply'");
  updateProject(db, project.id, { supervisionMode: 'supervised' });
  postUserMessage(db, conv.id, { content: '¿Qué hace el carrito?', agent: 'claude' }, attachments);
  await worker.tick();
  assert.equal(fake.calls(), 1);
  db.close();
});
