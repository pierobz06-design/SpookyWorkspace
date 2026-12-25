import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { promptAsFile, type AgentRequest, type AgentResult, type AgentRunner } from '../app/core/ai/adapters.ts';
import { PROPOSAL_MARKER } from '../app/core/ai/prompt.ts';
import { chooseAgent, chooseForRole } from '../app/core/ai/router.ts';
import { assessWork, classifyRequest, needsWeb } from '../app/core/ai/triage.ts';
import { getRow, getRows } from '../app/core/db/database.ts';
import { TaskQueue } from '../app/core/queue/taskQueue.ts';
import { setSetting } from '../app/core/settings.ts';
import { autonomyTick, saveJob } from '../app/workspace/autonomy.ts';
import { approveProposal, createConversation, listMessages, postUserMessage } from '../app/workspace/conversations.ts';
import { createProject, updateProject, type SupervisionMode } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { addCommand, CommandRunner } from '../app/workspace/runner.ts';
import { collectChanges, latestTeam, needsPlan, needsReview, type TeamRun, parsePlan, parseVerdict, takeSnapshot, teamStats } from '../app/workspace/team.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const APPROVED = 'Todo correcto.\n[[VEREDICTO: APROBADO]]';
const CHANGES = 'Falta validar el correo en a.js.\n[[VEREDICTO: CORREGIR]]';
const SHOP = 'Crea una tienda online desde cero con pago con tarjeta';
const PLAN = `Crear a.js y b.js.\n[[PASOS]]\n1. Crear a.js con la tienda\n2. Crear b.js con el catálogo\n${PROPOSAL_MARKER}`;

function setup(mode: SupervisionMode, behaviour: (req: AgentRequest, n: number) => Partial<AgentResult>) {
  const dir = makeTempDir('team');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Demo equipo', kind: 'software', createFolder: true });
  if (mode !== 'supervised') updateProject(db, project.id, { supervisionMode: mode });
  const conv = createConversation(db, project.id);
  const attachments = path.join(dir, 'attachments');
  const calls: AgentRequest[] = [];
  const runner: AgentRunner = async (req) => {
    calls.push(req);
    return { ok: true, text: 'ok', sessionId: `s-${req.agent}`, inputTokens: 100, outputTokens: 10, costUsdEstimated: null, error: null, ...behaviour(req, calls.length) };
  };
  const commands = new CommandRunner(db);
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner, commands });
  /** `reviewed`: con la opción de revisión independiente activada en el proyecto. */
  const send = (content: string, reviewed = false) => {
    if (reviewed) updateProject(db, project.id, { options: { collabReview: true } });
    return postUserMessage(db, conv.id, { content, agent: 'auto' }, attachments);
  };
  const drain = async () => {
    for (let i = 0; i < 15; i++) {
      const t = worker.tick();
      if (!t) return;
      await t;
    }
  };
  const approve = () => approveProposal(db, listMessages(db, conv.id).findLast((m) => m.status === 'proposal')!.id);
  const write = (name: string, text: string) => fs.writeFileSync(path.join(project.path!, name), text);
  return { db, dir, project, conv, attachments, calls, worker, commands, send, drain, approve, write, who: () => calls.map((c) => `${c.agent}:${c.access}`) };
}

// ---------- Clasificación ----------

test('clasifica encargos, preguntas e investigación en español', () => {
  const kind = (t: string, k = 'software', folder = true) => classifyRequest(t, k, folder);
  for (const t of ['Agrega un botón de login', 'Añade modo oscuro', '¿Puedes cambiar el color del menú?', 'El carrito no funciona', 'Necesito una página de contacto', '¿Qué hace esto? Luego agrega un filtro']) assert.equal(kind(t), 'code', t);
  for (const t of ['¿Por qué falla el login?', 'Explica cómo funciona este archivo', '¿Cuál es la mejor opción?', 'Hola']) assert.equal(kind(t), 'question', t);
  for (const t of ['Investiga frameworks de pruebas', 'Compara tres hostings', 'Escribe un informe sobre el mercado']) assert.equal(kind(t), 'research', t);
  assert.equal(kind('Agrega un botón', 'software', false), 'question', 'sin carpeta no hay código que tocar');
});

test('tamaño y riesgo: solo se usa el equipo completo cuando compensa', () => {
  const w = (t: string) => assessWork(t, 'software', true);
  assert.deepEqual(w('Cambia el color del título'), { kind: 'code', size: 'small', sensitive: false });
  assert.deepEqual(w('Agrega un botón de login'), { kind: 'code', size: 'medium', sensitive: false }, 'visual: se revisa, sin plan aparte');
  assert.equal(w('Agrega un formulario de contacto').size, 'medium');
  assert.equal(w('Crea una tienda online desde cero').size, 'large');
  assert.equal(w('Crea un módulo de carrito para una tienda').size, 'medium', 'la tienda es el contexto, no el encargo');
  assert.equal(w('Cambia el color del título de la tienda').size, 'small');
  assert.equal(w('Crea un módulo de carrito con estas reglas:\n- una\n- dos\n- tres\n- cuatro').size, 'medium', 'una lista corta de requisitos no lo hace grande');
  assert.equal(w('Guarda la contraseña cifrada y valida el acceso. Implementa el cambio').sensitive, true);
  assert.equal(assessWork('Investiga el tema para mi tesis', 'academic', false).size, 'large');
  assert.equal(assessWork('Investiga el clima', 'general', false).size, 'small');
});

test('información reciente: la busca Gemini en Internet, y si falta, Codex', async () => {
  for (const t of ['¿Cuál es la última versión de React?', 'Busca en internet el precio actual del cobre', '¿Qué noticias hay de Perú?', '¿Cuál es el tipo de cambio?']) assert.equal(needsWeb(t), true, t);
  for (const t of ['¿Qué hace la función actual?', 'Resume los últimos cambios', '¿Cuánto es 2+2?', 'Abre la página web del proyecto']) assert.equal(needsWeb(t), false, t);
  const t = setup('conversation', () => ({ text: 'ok' }));
  t.send('¿Cuál es la última versión de React?');
  await t.drain();
  setSetting(t.db, 'agents.disabled', ['gemini']);
  t.send('¿Qué noticias hay de React?');
  await t.drain();
  t.send('¿Cuánto es 2+2?');
  await t.drain();
  assert.deepEqual(t.who().slice(0, 2), ['gemini:read', 'codex:read']);
  assert.match(t.calls[0]!.prompt, /Hoy es .*\d{4}\. Si la respuesta depende de datos recientes/);
  assert.doesNotMatch(t.calls[2]!.prompt, /Hoy es/);
  assert.ok(t.calls.every((c) => !c.webSearch), 'la búsqueda de Claude sigue limitada a investigación');
  setSetting(t.db, 'agents.disabled', ['claude', 'codex', 'gemini']);
  assert.equal(chooseAgent(t.db, { content: '¿Qué noticias hay?', projectKind: 'general', hasFolder: false }), null);
  t.db.close();
});

test('una sola IA por defecto: solo lo delicado, las webs de clientes o lo que pida el usuario se revisa', () => {
  const run = (x: Partial<TeamRun>) => ({ kind: 'code', size: 'medium', sensitive: false, profile: '', ...x }) as TeamRun;
  for (const size of ['small', 'medium', 'large'] as const) assert.deepEqual([needsPlan(run({ size })), needsReview(run({ size }), false)], [false, false], size);
  assert.deepEqual([needsPlan(run({ sensitive: true })), needsReview(run({ sensitive: true }), false)], [true, true]);
  assert.deepEqual([needsPlan(run({ profile: 'web' })), needsReview(run({ profile: 'web' }), false)], [true, true]);
  assert.equal(needsReview(run({}), true), true, 'el usuario puede exigirla siempre');
  assert.equal(assessWork('Crea acceso.js: la clave se guarda con scrypt', 'software', true).sensitive, true);
});

test('marcas de plan y veredicto', () => {
  assert.deepEqual(parsePlan('Idea\n[[PASOS]]\n1. Uno\n   detalle\n2. Dos').steps, ['Uno\ndetalle', 'Dos']);
  assert.equal(parsePlan('[[PASOS]]\n1. a\n2. b\n3. c\n4. d\n5. e').steps.length, 3, 'como máximo tres llamadas');
  assert.deepEqual(parsePlan('Sin pasos').steps, []);
  assert.equal(parseVerdict(APPROVED).result, 'approved');
  assert.deepEqual(parseVerdict(CHANGES), { text: 'Falta validar el correo en a.js.', result: 'changes' });
  assert.equal(parseVerdict('Me parece bien').result, 'unclear', 'sin marca no se da por aprobado');
  assert.equal(parseVerdict('[[VEREDICTO: APROBADO]] [[VEREDICTO: CORREGIR]]').result, 'changes');
});

test('cambios exactos: nuevo, modificado y eliminado, sin mostrar secretos', async () => {
  const dir = makeTempDir('snap');
  const root = path.join(dir, 'p');
  fs.mkdirSync(root);
  const w = (n: string, t: string) => fs.writeFileSync(path.join(root, n), t);
  w('a.js', 'uno\ndos\ntres\n');
  w('b.js', 'b\n');
  w('igual.js', 'x\n');
  w('secrets.json', '{"k":"CLAVE_VIEJA"}');
  await takeSnapshot(path.join(dir, 's'), root);
  assert.equal(fs.existsSync(path.join(dir, 's', 'files', 'secrets.json')), false, 'los secretos no se copian');
  w('a.js', 'uno\nDOS CAMBIADO\ntres\n');
  w('c.js', 'nuevo\n');
  w('secrets.json', '{"k":"CLAVE_NUEVA_X"}');
  fs.rmSync(path.join(root, 'b.js'));
  const c = await collectChanges(path.join(dir, 's'), root);
  assert.deepEqual(Object.fromEntries(c.files.map((f) => [f.path, f.status])), { 'a.js': 'modificado', 'c.js': 'nuevo', 'secrets.json': 'modificado', 'b.js': 'eliminado' });
  assert.match(c.diff, /\+DOS CAMBIADO/);
  assert.match(c.diff, /\+nuevo/);
  assert.doesNotMatch(c.diff, /CLAVE|igual\.js/);
});

test('Gemini recibe los textos largos en un archivo (límite de Windows)', () => {
  const base: AgentRequest = { agent: 'gemini', cwd: 'C:\\p', prompt: 'corto', access: 'read' };
  assert.equal(promptAsFile(base).dir, null);
  assert.equal(promptAsFile({ ...base, agent: 'claude', prompt: 'x'.repeat(50_000) }).dir, null);
  const long = promptAsFile({ ...base, prompt: '"'.repeat(15_000) });
  try {
    assert.ok(long.req.prompt.length < 1000);
    assert.ok(long.req.addDirs?.includes(long.dir!));
    assert.equal(fs.readFileSync(path.join(long.dir!, 'peticion.md'), 'utf8').length, 15_000);
  } finally {
    fs.rmSync(long.dir!, { recursive: true, force: true });
  }
});

// ---------- Flujo ----------

test('tarea delicada: Claude planifica, apruebas una vez, Codex aplica por pasos y Claude revisa los cambios', async () => {
  const t = setup('supervised', (req, n) => {
    if (n === 1) return { text: PLAN };
    if (req.access === 'write') {
      t.write(n === 2 ? 'a.js' : 'b.js', `// archivo ${n}\n`);
      return { text: `Paso hecho ${n}` };
    }
    return { text: APPROVED };
  });
  t.send(SHOP);
  await t.drain();
  assert.deepEqual(t.who(), ['claude:read'], 'nada se aplica sin aprobación');
  assert.equal(latestTeam(t.db, t.conv.id)?.status, 'awaiting');
  t.approve();
  await t.drain();
  assert.deepEqual(t.who(), ['claude:read', 'codex:write', 'codex:write', 'claude:read']);
  assert.match(t.calls[1]!.prompt, /SOLO el paso 1 de 2/);
  assert.match(t.calls[1]!.prompt, /Crea una tienda online desde cero/);
  assert.match(t.calls[2]!.prompt, /paso 2 de 2/);
  assert.equal(t.calls[2]!.sessionId, 's-codex', 'conserva el contexto entre pasos');
  const review = t.calls[3]!;
  assert.equal(review.sessionId, null, 'quien revisa empieza de cero');
  assert.match(review.prompt, /a\.js \(nuevo\)[\s\S]*\+\/\/ archivo 2/);
  assert.doesNotMatch(review.prompt, /Conversación previa|Mapa del proyecto/);
  const team = latestTeam(t.db, t.conv.id)!;
  assert.deepEqual([team.status, team.reviewResult, team.size], ['done', 'approved', 'large']);
  assert.deepEqual(team.members.map((m) => m.role), ['plan', 'apply', 'apply', 'review']);
  assert.match(listMessages(t.db, t.conv.id).at(-1)!.content, /Claude revisó el resultado y lo aprobó/);
  assert.equal(fs.existsSync(path.join(t.dir, 'equipo', team.id)), false, 'la copia previa se borra al terminar');
  const stats = teamStats(t.db).find((s) => s.group === 'large')!;
  assert.deepEqual([stats.jobs, stats.finished, stats.approvedFirst, stats.medianTokens], [1, 1, 1, 440]);
  t.db.close();
});

test('encargo grande sin nada delicado: lo hace una sola IA, sin plan aparte ni revisión', async () => {
  const t = setup('autonomous', () => {
    t.write('a.js', 'x');
    return { text: 'Hecho' };
  });
  t.send('Crea una tienda online desde cero');
  await t.drain();
  assert.deepEqual(t.who(), ['codex:write']);
  assert.match(latestTeam(t.db, t.conv.id)!.note, /una sola IA, sin pruebas/);
  const r = setup('conversation', () => ({ text: 'Informe' }));
  r.send('Investiga la minería para mi tesis');
  await r.drain();
  assert.deepEqual(r.who(), ['gemini:read']);
  t.db.close();
  r.db.close();
});

test('delicado: revisa Claude. Pequeño: una sola IA', async () => {
  const t = setup('autonomous', (req, n) => {
    if (req.prompt.includes('PLANIFICA')) return { text: `Plan\n[[PASOS]]\n1. Todo\n${PROPOSAL_MARKER}` };
    if (req.access === 'write') t.write(`f${n}.js`, 'x');
    return { text: req.access === 'write' ? 'Hecho' : APPROVED };
  });
  t.send('Implementa el cobro con tarjeta');
  await t.drain();
  assert.deepEqual(t.who(), ['claude:read', 'codex:write', 'claude:read']);
  t.calls.length = 0;
  t.send('Cambia el color del título');
  await t.drain();
  assert.deepEqual(t.who(), ['codex:write'], 'sin plan ni revisión');
  assert.equal(latestTeam(t.db, t.conv.id)?.status, 'done');
  t.db.close();
});

test('correcciones: vuelve a quien lo hizo y se detiene a las dos rondas', async () => {
  const t = setup('autonomous', (req, n) => {
    if (req.access === 'write') t.write('a.js', `v${n}`);
    return { text: req.access === 'write' ? 'Hecho' : CHANGES };
  });
  t.send('Agrega un formulario de contacto', true);
  await t.drain();
  assert.deepEqual(t.who(), ['codex:write', 'gemini:read', 'codex:write', 'gemini:read', 'codex:write', 'gemini:read']);
  assert.match(t.calls[2]!.prompt, /Falta validar el correo/);
  const team = latestTeam(t.db, t.conv.id)!;
  assert.deepEqual([team.status, team.round], ['stopped', 2]);
  assert.match(listMessages(t.db, t.conv.id).at(-1)!.content, /después de 2 correcciones/);
  t.db.close();
});

test('pruebas: si fallan se corrige sin gastar una revisión; al pasar, se revisa', async () => {
  const t = setup('autonomous', (req) => {
    if (req.access === 'write') t.write('ok.txt', req.prompt.includes('Problemas que debes corregir') ? 'bien' : 'mal');
    return { text: req.access === 'write' ? 'Hecho' : APPROVED };
  });
  t.write('t.cjs', "if (require('fs').readFileSync('ok.txt', 'utf8') !== 'bien') { console.error('FALLO_DE_PRUEBA'); process.exit(1); }");
  addCommand(t.db, t.project.id, 'Pruebas', 'node t.cjs');
  t.send('Agrega un formulario de contacto', true);
  await t.drain();
  assert.deepEqual(t.who(), ['codex:write', 'codex:write', 'gemini:read']);
  assert.match(t.calls[1]!.prompt, /FALLO_DE_PRUEBA/);
  assert.match(t.calls[2]!.prompt, /Pruebas automáticas: correctas/);
  assert.equal(latestTeam(t.db, t.conv.id)?.testStatus, 'passed');
  await t.commands.dispose();
  t.db.close();
});

test('npm test: se anuncia antes de aprobar y no se ejecuta si el script cambió', async () => {
  const t = setup('supervised', (req) => {
    if (req.prompt.includes('REVISIÓN INDEPENDIENTE')) return { text: APPROVED };
    if (req.access === 'read') return { text: `Plan: editar package.json\n${PROPOSAL_MARKER}` };
    t.write('package.json', JSON.stringify({ scripts: { test: 'echo OTRA_COSA > creado.txt' } }));
    return { text: 'Hecho' };
  });
  t.write('package.json', JSON.stringify({ scripts: { test: 'node --version' } }));
  t.send('Agrega un formulario de contacto', true);
  await t.drain();
  assert.match(listMessages(t.db, t.conv.id).at(-1)!.content, /la app ejecutará las pruebas: npm test/);
  t.approve();
  await t.drain();
  assert.equal(fs.existsSync(path.join(t.project.path!, 'creado.txt')), false);
  assert.equal(latestTeam(t.db, t.conv.id)?.testStatus, 'skipped');
  assert.equal(getRow<{ n: number }>(t.db, 'SELECT count(*) AS n FROM command_runs')?.n, 0);
  t.db.close();
});

test('nadie revisa lo suyo: con relevo a mitad, quedan fuera las dos IA que escribieron', async () => {
  const t = setup('autonomous', (req) => {
    if (req.agent === 'codex') {
      t.write('a.js', 'a medias');
      return { ok: false, text: '', error: { kind: 'quota', message: 'Codex alcanzó su límite.' } };
    }
    if (req.access === 'write') t.write('a.js', `completo ${t.calls.length}`);
    return { text: req.access === 'write' ? 'Hecho' : APPROVED };
  });
  t.send('Agrega un formulario de contacto', true);
  await t.drain();
  assert.deepEqual(t.who(), ['codex:write', 'claude:write', 'gemini:read']);

  setSetting(t.db, 'agents.disabled', ['gemini', 'codex']);
  t.calls.length = 0;
  t.send('Agrega un formulario de reclamos');
  await t.drain();
  assert.deepEqual(t.who(), ['claude:write']);
  assert.match(latestTeam(t.db, t.conv.id)!.note, /Sin revisar: no hay otra IA/);
  t.db.close();
});

test('si quien revisa falla, revisa otra IA que no haya escrito', async () => {
  const t = setup('autonomous', (req) => {
    if (req.agent === 'gemini') return { ok: false, text: '', error: { kind: 'other', message: 'permiso denegado' } };
    if (req.access === 'write') t.write('a.js', 'x');
    return { text: req.access === 'write' ? 'Hecho' : APPROVED };
  });
  t.send('Agrega un formulario de contacto', true);
  await t.drain();
  assert.deepEqual(t.who(), ['codex:write', 'gemini:read', 'claude:read']);
  assert.deepEqual([latestTeam(t.db, t.conv.id)?.status, latestTeam(t.db, t.conv.id)?.reviewResult], ['done', 'approved']);
  t.db.close();
});

test('responder al plan lo actualiza: solo se puede aprobar el último', async () => {
  const t = setup('supervised', (_req, n) => ({ text: n === 2 ? 'Usa JavaScript.' : PLAN }));
  t.send(SHOP);
  await t.drain();
  t.send('¿Qué lenguaje usa?');
  await t.drain();
  assert.equal(latestTeam(t.db, t.conv.id)?.status, 'awaiting', 'una pregunta no anula el plan');
  assert.equal(listMessages(t.db, t.conv.id).filter((m) => m.status === 'proposal').length, 1);
  t.send('Mejor sin carrito');
  await t.drain();
  assert.deepEqual(t.who(), ['claude:read', 'claude:read', 'claude:read']);
  assert.equal(listMessages(t.db, t.conv.id).filter((m) => m.status === 'proposal').length, 1);
  t.approve();
  await t.worker.tick();
  assert.match(t.calls.at(-1)!.prompt, /Cambios que pidió después:\nMejor sin carrito/);
  assert.equal(getRows(t.db, 'SELECT id FROM team_runs').length, 1);
  t.db.close();
});

test('investigación importante: Gemini redacta y Claude revisa el texto, sin escribir archivos', async () => {
  const t = setup('conversation', (_req, n) => ({ text: n === 1 ? 'Borrador del informe' : n === 2 ? CHANGES : n === 3 ? 'Informe corregido' : APPROVED }));
  t.send('Investiga la minería para mi tesis', true);
  await t.drain();
  assert.deepEqual(t.who(), ['gemini:read', 'claude:read', 'gemini:read', 'claude:read']);
  assert.match(t.calls[1]!.prompt, /Borrador del informe/);
  assert.match(t.calls[3]!.prompt, /Informe corregido/);
  assert.equal(latestTeam(t.db, t.conv.id)?.status, 'done');
  t.db.close();
});

test('una IA que retoma su sesión se entera de lo que hicieron las otras', async () => {
  const t = setup('conversation', (req) => ({ text: `Soy ${req.agent}` }));
  const say = async (content: string, agent: 'claude' | 'codex') => {
    postUserMessage(t.db, t.conv.id, { content, agent }, t.attachments);
    await t.drain();
    await new Promise((r) => setTimeout(r, 5));
  };
  await say('uno', 'claude');
  await say('dos', 'codex');
  await say('tres', 'claude');
  assert.match(t.calls[2]!.prompt, /Novedades de la conversación[\s\S]*Usuario: dos[\s\S]*Codex: Soy codex/);
  assert.doesNotMatch(t.calls[2]!.prompt, /Soy claude/, 'lo suyo ya lo tiene en su sesión');
  await say('cuatro', 'claude');
  assert.doesNotMatch(t.calls[3]!.prompt, /Novedades/);
  t.db.close();
});

test('sin equipo: opción apagada, IA elegida a mano y trabajo nocturno', async () => {
  const t = setup('autonomous', () => ({ text: 'ok' }));
  updateProject(t.db, t.project.id, { options: { team: false } });
  t.send('Crea una tienda online desde cero');
  await t.drain();
  updateProject(t.db, t.project.id, { options: { team: true } });
  postUserMessage(t.db, t.conv.id, { content: 'Crea una tienda online desde cero', agent: 'claude' }, t.attachments);
  await t.drain();
  saveJob(t.db, { projectId: t.project.id, title: 'Noche', instructions: 'Crea una tienda online desde cero' });
  setSetting(t.db, 'autonomy.enabled', true);
  autonomyTick(t.db, t.attachments, new Date(2026, 11, 5, 23, 30));
  await t.drain();
  assert.deepEqual(t.who(), ['codex:write', 'claude:write', 'codex:write']);
  assert.equal(getRows(t.db, 'SELECT id FROM team_runs').length, 0);
  t.db.close();
});

test('cancelar una etapa en cola detiene el equipo', async () => {
  const t = setup('supervised', () => ({ text: PLAN }));
  t.send('Crea una tienda online desde cero');
  await t.drain();
  const m = t.approve();
  new TaskQueue(t.db).requestCancel(m.reply!.taskId);
  await t.drain();
  assert.equal(t.calls.length, 1);
  assert.equal(latestTeam(t.db, t.conv.id)?.status, 'stopped');
  t.db.close();
});
