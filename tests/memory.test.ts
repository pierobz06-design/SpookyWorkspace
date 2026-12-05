import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { getRow } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { createConversation, listMessages, postUserMessage } from '../app/workspace/conversations.ts';
import {
  agentStats,
  containsSecret,
  createMemory,
  deleteMemory,
  exportMemories,
  extractMemoryProposals,
  listMemories,
  memoriesForPrompt,
  saveSkill,
  setFeedback,
  setSkillStatus,
  similarMemories,
  skillsForPrompt,
  updateMemory,
} from '../app/workspace/memory.ts';
import { createProject, ProjectError } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const dir = makeTempDir('mem');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const a = createProject(db, { name: 'Clínica', kind: 'software', createFolder: false });
  const b = createProject(db, { name: 'Tesis', kind: 'academic', createFolder: false });
  return { db, dir, a, b };
}

test('nunca guarda secretos', () => {
  for (const s of ['mi clave sk-abcdefghijklmnopqrstuv', 'password: hunter22', 'contraseña = gatito123', 'token: ghp_abcdefghijklmnopqrstuvwxyz12', '-----BEGIN RSA PRIVATE KEY-----']) {
    assert.ok(containsSecret(s), s);
  }
  assert.ok(!containsSecret('Prefiere explicaciones con ejemplos en soles peruanos'));
  const { db } = setup();
  assert.throws(() => createMemory(db, { scope: 'global', kind: 'preference', content: 'api_key: AIzaSyA1234567890abcdefghijklmnopqrstu' }), ProjectError);
  db.close();
});

test('lo escrito por el usuario queda validado; lo propuesto por una IA, pendiente', () => {
  const { db, a } = setup();
  const u = createMemory(db, { scope: 'global', kind: 'preference', content: 'Explicar todo en español y para principiantes' });
  assert.equal(u.status, 'validated');
  assert.equal(u.confidence, 'media');
  const p = createMemory(db, { scope: 'project', projectId: a.id, kind: 'project', content: 'Usa Bootstrap 5', source: 'agent', sourceAgent: 'Claude' });
  assert.equal(p.status, 'proposal');
  assert.equal(p.confidence, 'baja');
  assert.equal(p.projectName, 'Clínica');
  const v = updateMemory(db, p.id, { status: 'validated', content: 'Usa Bootstrap 5.3 (pedido del profesor)' });
  assert.equal(v.version, 2, 'cambiar el contenido sube la versión');
  assert.throws(() => createMemory(db, { scope: 'project', kind: 'project', content: 'sin proyecto' }), ProjectError);
  db.close();
});

test('aislamiento: los recuerdos de un proyecto nunca llegan a otro', () => {
  const { db, a, b } = setup();
  createMemory(db, { scope: 'global', kind: 'preference', content: 'Responder siempre en español' });
  createMemory(db, { scope: 'project', projectId: a.id, kind: 'business', content: 'El cliente de la clínica paga a 30 días' });
  createMemory(db, { scope: 'project', projectId: a.id, kind: 'project', content: 'Propuesta pendiente de revisión', source: 'agent' });
  const forB = memoriesForPrompt(db, b.id, 'paga cliente clínica')!;
  assert.match(forB, /Responder siempre en español/);
  assert.doesNotMatch(forB, /clínica paga/, 'dato privado de otro proyecto');
  const forA = memoriesForPrompt(db, a.id, '¿cuándo paga el cliente?')!;
  assert.match(forA, /\[este proyecto\] El cliente de la clínica paga a 30 días/);
  assert.doesNotMatch(forA, /Propuesta pendiente/, 'las propuestas no se usan hasta validarlas');
  assert.ok(listMemories(db, { statuses: ['validated'] }).every((m) => m.lastUsedAt !== null || m.scope === 'project'));
  db.close();
});

test('vigencia, obsolescencia y posibles contradicciones', () => {
  const { db, a } = setup();
  createMemory(db, { scope: 'project', projectId: a.id, kind: 'technical', content: 'El hosting del proyecto es Hostinger plan básico', validUntil: '2020-01-01T00:00:00Z' });
  const old = createMemory(db, { scope: 'project', projectId: a.id, kind: 'technical', content: 'La base de datos del proyecto es MySQL 8' });
  assert.equal(memoriesForPrompt(db, a.id, 'hosting del proyecto')?.includes('Hostinger') ?? false, false, 'vencido: no se usa');
  const nuevo = createMemory(db, { scope: 'project', projectId: a.id, kind: 'technical', content: 'La base de datos del proyecto es PostgreSQL 16', source: 'agent' });
  assert.deepEqual(similarMemories(db, nuevo.id).map((m) => m.id), [old.id], 'aviso de posible contradicción');
  updateMemory(db, old.id, { status: 'obsolete' });
  assert.deepEqual(similarMemories(db, nuevo.id), []);
  deleteMemory(db, nuevo.id);
  const exported = exportMemories(db) as { memories: unknown[] };
  assert.equal(exported.memories.length, 2);
  db.close();
});

test('las IA proponen recuerdos con [[RECUERDO: …]] y quedan pendientes de validar', async () => {
  const { db, dir, a } = setup();
  assert.deepEqual(extractMemoryProposals('Hecho.\n[[RECUERDO: Prefiere Tailwind]]'), { text: 'Hecho.', proposals: ['Prefiere Tailwind'] });
  const runner: AgentRunner = async () => ({
    ok: true,
    text: 'Listo, usaré tablas simples.\n[[RECUERDO: El usuario prefiere tablas simples sin gráficos]]\n[[RECUERDO: password: 1234abcd]]',
    sessionId: null,
    inputTokens: 1,
    outputTokens: 1,
    costUsdEstimated: null,
    error: null,
  });
  const att = path.join(dir, 'att');
  const worker = new ReplyWorker(db, { attachmentsDir: att, runner });
  const conv = createConversation(db, a.id);
  postUserMessage(db, conv.id, { content: 'Hazlo simple', agent: 'claude' }, att);
  await worker.tick();
  const reply = listMessages(db, conv.id).at(-1)!;
  assert.equal(reply.content, 'Listo, usaré tablas simples.', 'las marcas no se muestran');
  assert.equal(reply.memoryProposals, 1, 'la que parecía un secreto se descartó');
  const proposals = listMemories(db, { statuses: ['proposal'] });
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0]?.sourceAgent, 'Claude');
  assert.equal(proposals[0]?.sourceMessageId, reply.id);
  db.close();
});

test('la IA recibe solo memoria validada y las habilidades activas que aplican', async () => {
  const { db, dir, a } = setup();
  createMemory(db, { scope: 'global', kind: 'preference', content: 'Usar soles peruanos (S/) en los precios' });
  const skill = saveSkill(db, {
    name: 'Cotización web',
    goal: 'Preparar cotizaciones de páginas web',
    triggerWords: 'cotización, cotizar, presupuesto',
    procedure: '1. Listar módulos. 2. Estimar horas. 3. Sumar hosting y dominio. 4. Margen 30 %.',
  });
  assert.throws(() => setSkillStatus(db, skill.id, 'active'), /evidencia/, 'no se activa sin evidencia');
  saveSkill(db, { ...skill, evidence: 'Usada en 3 cotizaciones aceptadas en noviembre' });
  setSkillStatus(db, skill.id, 'active');
  assert.match(skillsForPrompt(db, 'Necesito COTIZAR una web')!, /Margen 30/);
  assert.equal(skillsForPrompt(db, 'Hola'), null);

  const prompts: string[] = [];
  const runner: AgentRunner = async (req) => {
    prompts.push(req.prompt);
    return { ok: true, text: 'ok', sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null };
  };
  const att = path.join(dir, 'att');
  const worker = new ReplyWorker(db, { attachmentsDir: att, runner });
  const conv = createConversation(db, a.id);
  postUserMessage(db, conv.id, { content: 'Prepara la cotización del sitio', agent: 'claude' }, att);
  await worker.tick();
  assert.match(prompts[0]!, /memoria validada[\s\S]*soles peruanos/);
  assert.match(prompts[0]!, /Habilidades validadas[\s\S]*Cotización web/);
  assert.match(prompts[0]!, /\[\[RECUERDO:/, 'se explica cómo proponer recuerdos');
  db.close();
});

test('evaluación objetiva: valoraciones y estadísticas reales por IA', async () => {
  const { db, dir, a } = setup();
  const runner: AgentRunner = async (req) => ({ ok: true, text: `respuesta de ${req.agent}`, sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null });
  const att = path.join(dir, 'att');
  const worker = new ReplyWorker(db, { attachmentsDir: att, runner });
  const conv = createConversation(db, a.id);
  postUserMessage(db, conv.id, { content: 'uno', agent: 'codex' }, att);
  await worker.tick();
  const reply = listMessages(db, conv.id).at(-1)!;
  setFeedback(db, reply.id, 1, 'clara');
  assert.equal(listMessages(db, conv.id).at(-1)?.rating, 1);
  assert.throws(() => setFeedback(db, listMessages(db, conv.id)[0]!.id, 1), ProjectError, 'no se valoran mensajes del usuario');
  const codex = agentStats(db).find((s) => s.agent === 'codex')!;
  assert.deepEqual({ runs: codex.runs, ok: codex.succeeded, useful: codex.useful, notUseful: codex.notUseful }, { runs: 1, ok: 1, useful: 1, notUseful: 0 });
  assert.equal(agentStats(db).find((s) => s.agent === 'gemini')?.medianSeconds, null, 'sin datos no se inventa nada');
  setFeedback(db, reply.id, 0);
  assert.equal(getRow(db, 'SELECT 1 FROM message_feedback'), undefined);
  db.close();
});
