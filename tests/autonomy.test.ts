import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { getRow, run } from '../app/core/db/database.ts';
import { homeSummary } from '../app/core/home.ts';
import { setSetting } from '../app/core/settings.ts';
import { autonomyTick, inWindow, listJobs, nightReport, nightStart, saveJob } from '../app/workspace/autonomy.ts';
import { createProject } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const NIGHT = new Date(2026, 11, 5, 23, 30);
const DAY = new Date(2026, 11, 5, 14, 0);

function setup() {
  const dir = makeTempDir('night');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Web clínica', kind: 'software', createFolder: true });
  const attachments = path.join(dir, 'adjuntos');
  return { db, dir, project, attachments };
}

test('horario nocturno que cruza la medianoche', () => {
  assert.equal(inWindow(23, 23, 6), true);
  assert.equal(inWindow(3, 23, 6), true);
  assert.equal(inWindow(6, 23, 6), false);
  assert.equal(inWindow(14, 23, 6), false);
  assert.equal(nightStart(new Date(2026, 11, 6, 3, 0), 23).getDate(), 5);
  assert.equal(nightStart(new Date(2026, 11, 5, 23, 10), 23).getDate(), 5);
});

test('desactivada por defecto; con autonomía activa solo trabaja en horario y respeta el máximo por noche', () => {
  const { db, project, attachments } = setup();
  const job = saveJob(db, { projectId: project.id, title: 'Pruebas', instructions: 'Ejecuta las pruebas y corrige fallos menores', maxRunsPerNight: 1 });
  assert.equal(autonomyTick(db, attachments, NIGHT).skipped, 'Autonomía desactivada');
  setSetting(db, 'autonomy.enabled', true);
  assert.equal(autonomyTick(db, attachments, DAY).skipped, 'Fuera del horario');
  const r = autonomyTick(db, attachments, NIGHT);
  assert.deepEqual(r.started, [job.id]);
  const msg = getRow<{ content: string }>(db, "SELECT content FROM messages WHERE role = 'user' ORDER BY created_at DESC LIMIT 1");
  assert.match(msg!.content, /Trabajo autónomo nocturno/);
  assert.match(msg!.content, /detente y explica qué decisión queda pendiente/);
  assert.deepEqual(autonomyTick(db, attachments, NIGHT).started, [], 'no duplica mientras sigue en cola');
  // Marca la tarea como terminada: el máximo por noche (1) impide otra.
  run(db, "UPDATE tasks SET status = 'succeeded' WHERE kind = 'chat.reply'");
  assert.deepEqual(autonomyTick(db, attachments, new Date(2026, 11, 6, 2, 0)).started, []);
  db.close();
});

test('se detiene por parada de emergencia, presupuesto y cancela lo que quedó en cola al amanecer', () => {
  const { db, project, attachments } = setup();
  saveJob(db, { projectId: project.id, title: 'Auditoría', instructions: 'Revisa dependencias y seguridad del proyecto' });
  setSetting(db, 'autonomy.enabled', true);
  setSetting(db, 'system.emergencyStop', true);
  assert.equal(autonomyTick(db, attachments, NIGHT).skipped, 'Parada de emergencia activa');
  setSetting(db, 'system.emergencyStop', false);
  setSetting(db, 'budget.dailyRuns', 1);
  run(db, "INSERT INTO agent_runs (id, agent, access, status, started_at) VALUES ('x', 'claude', 'read', 'succeeded', ?)", NIGHT.toISOString());
  assert.equal(autonomyTick(db, attachments, NIGHT).skipped, 'Presupuesto de IA agotado');
  setSetting(db, 'budget.dailyRuns', 0);
  assert.equal(autonomyTick(db, attachments, NIGHT).started.length, 1);
  const morning = autonomyTick(db, attachments, new Date(2026, 11, 6, 7, 0));
  assert.equal(morning.cancelled, 1);
  assert.equal(getRow<{ status: string }>(db, "SELECT status FROM tasks WHERE kind = 'chat.reply'")?.status, 'cancelled');
  db.close();
});

test('dos errores seguidos pausan el objetivo; el informe aparece en Inicio', async () => {
  const { db, project, attachments } = setup();
  const job = saveJob(db, { projectId: project.id, title: 'Investigación', instructions: 'Investiga competidores de la clínica', maxRunsPerNight: 5 });
  setSetting(db, 'autonomy.enabled', true);
  const failing: AgentRunner = async () => ({ ok: false, text: '', sessionId: null, inputTokens: null, outputTokens: null, costUsdEstimated: null, error: { kind: 'other', message: 'falló la herramienta' } });
  setSetting(db, 'agents.failover', false);
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner: failing });
  for (let i = 0; i < 2; i++) {
    assert.equal(autonomyTick(db, attachments, NIGHT).started.length, 1);
    // Sin reintentos: el fallo queda registrado.
    run(db, "UPDATE tasks SET max_attempts = 1 WHERE status = 'pending'");
    await worker.tick();
    run(db, "UPDATE tasks SET status = 'failed' WHERE status IN ('pending', 'running')");
  }
  autonomyTick(db, attachments, NIGHT);
  const paused = listJobs(db).find((j) => j.id === job.id)!;
  assert.equal(paused.status, 'paused');
  assert.match(paused.pausedReason, /Dos errores seguidos/);
  const report = nightReport(db, new Date(2026, 11, 6, 7, 0));
  assert.equal(report.counts.failed, 2);
  const item = homeSummary(db, new Date(2026, 11, 6, 7, 0)).attention.find((a) => a.type === 'night_report');
  assert.match(item!.title, /2 con error/);
  assert.match(item!.detail!, /En pausa: Investigación/);
  db.close();
});
