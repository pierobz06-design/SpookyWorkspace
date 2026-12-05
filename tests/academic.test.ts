import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { homeSummary } from '../app/core/home.ts';
import { setSetting } from '../app/core/settings.ts';
import { addDelivery, getAcademic, saveAcademic, setDeliveryDone, upcomingDeliveries } from '../app/workspace/academic.ts';
import { createConversation, postUserMessage } from '../app/workspace/conversations.ts';
import { createProject } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const dir = makeTempDir('academic');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Sistema de biblioteca', kind: 'academic', createFolder: true });
  return { db, dir, project };
}

test('solo los proyectos académicos tienen curso, rúbrica y entregas; se guardan y se marcan entregadas', () => {
  const { db, project } = setup();
  const other = createProject(db, { name: 'Web', kind: 'software', createFolder: false });
  assert.throws(() => saveAcademic(db, other.id, { course: 'X' }), /Solo los proyectos académicos/);
  assert.deepEqual(getAcademic(db, project.id), { course: '', requirements: '', rubric: '', deliveries: [] }, 'empieza vacío, sin ejemplos');
  saveAcademic(db, project.id, { course: 'Programación II', requirements: 'Java 17, sin librerías externas' });
  saveAcademic(db, project.id, { rubric: 'Funcionalidad 40 %, código limpio 30 %, informe 30 %' });
  const a = addDelivery(db, project.id, { title: 'Avance 1', dueDate: '2026-12-07' });
  assert.equal(a.course, 'Programación II');
  assert.equal(a.requirements, 'Java 17, sin librerías externas', 'guardar la rúbrica no borra los requisitos');
  assert.equal(a.deliveries.length, 1);
  assert.throws(() => addDelivery(db, project.id, { title: 'Final', dueDate: '7/12/2026' }), /Fecha/);
  db.close();
});

test('entregas cercanas o vencidas avisan en Inicio; las entregadas no', () => {
  const { db, project } = setup();
  const now = new Date(2026, 11, 5, 10, 0);
  addDelivery(db, project.id, { title: 'Avance 1', dueDate: '2026-12-04' });
  addDelivery(db, project.id, { title: 'Avance 2', dueDate: '2026-12-08' });
  addDelivery(db, project.id, { title: 'Final', dueDate: '2026-12-20' });
  assert.deepEqual(upcomingDeliveries(db, now).map((d) => d.title), ['Avance 1', 'Avance 2']);
  const titles = homeSummary(db, now).attention.filter((a) => a.type === 'academic_due').map((a) => a.title);
  assert.deepEqual(titles, ['Entrega vencida: Avance 1', 'Entrega próxima: Avance 2']);
  setDeliveryDone(db, getAcademic(db, project.id).deliveries.find((d) => d.title === 'Avance 1')!.id, true);
  assert.deepEqual(upcomingDeliveries(db, now).map((d) => d.title), ['Avance 2']);
  db.close();
});

test('la IA recibe las reglas académicas, los requisitos del profesor y la rúbrica', async () => {
  const { db, dir, project } = setup();
  saveAcademic(db, project.id, { course: 'Programación II', requirements: 'Java 17, sin librerías externas', rubric: 'Funcionalidad 40 %' });
  const conv = createConversation(db, project.id);
  let prompt = '';
  const runner: AgentRunner = async (req) => {
    prompt = req.prompt;
    return { ok: true, text: 'Listo.', sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null };
  };
  const attachments = path.join(dir, 'adjuntos');
  postUserMessage(db, conv.id, { content: '¿Cómo empiezo?', agent: 'claude' }, attachments);
  await new ReplyWorker(db, { attachmentsDir: attachments, runner }).tick();
  for (const must of ['No inventes bibliografía', 'nivel principiante', 'defenderlo ante el profesor', 'Curso: Programación II', 'Java 17, sin librerías externas', 'Funcionalidad 40 %']) {
    assert.ok(prompt.includes(must), `falta «${must}»`);
  }
  db.close();
});
