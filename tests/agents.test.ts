import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { AGY_READONLY_COMMANDS, buildArgs, classifyError, newParseState, parseLine, type AgentRequest, type AgentResult, type AgentRunner } from '../app/core/ai/adapters.ts';
import { loadQuota, parseAgyUsage, parseClaudeRateLimit } from '../app/core/ai/agents.ts';
import { accessFor, buildPrompt, extractProposal, PROPOSAL_MARKER } from '../app/core/ai/prompt.ts';
import { getRow, getRows } from '../app/core/db/database.ts';
import { TaskQueue } from '../app/core/queue/taskQueue.ts';
import { setSetting } from '../app/core/settings.ts';
import { setEmergencyStop } from '../app/core/system.ts';
import { approveProposal, createConversation, listMessages, postUserMessage } from '../app/workspace/conversations.ts';
import { listEvents } from '../app/workspace/events.ts';
import { createProject, updateProject } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

// ---------- Lectura de eventos reales (líneas capturadas de los CLI en este PC) ----------

test('Claude: sesión, texto, cuota y resultado', () => {
  const s = newParseState();
  parseLine('claude', '{"type":"system","subtype":"init","session_id":"s-1"}', s);
  assert.equal(parseLine('claude', '{"type":"assistant","message":{"content":[{"type":"thinking","thinking":""}]}}', s), false);
  assert.equal(parseLine('claude', '{"type":"assistant","message":{"content":[{"type":"text","text":"Hola"}]}}', s), true);
  parseLine('claude', '{"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"five_hour":{"utilization":0.66,"resetsAt":1796450400},"seven_day":{"utilization":0.34,"resetsAt":1796742000}}}}', s);
  parseLine('claude', '{"type":"result","subtype":"success","is_error":false,"result":"Hola final","session_id":"s-1","total_cost_usd":0.11,"usage":{"input_tokens":4,"cache_creation_input_tokens":100,"cache_read_input_tokens":200,"output_tokens":17}}', s);
  assert.equal(s.sessionId, 's-1');
  assert.equal(s.text, 'Hola');
  assert.equal(s.final, 'Hola final');
  assert.equal(s.inputTokens, 304);
  assert.equal(s.outputTokens, 17);
  assert.equal(s.cost, 0.11);
  assert.deepEqual(s.quota?.map((w) => [w.label, w.remainingPercent]), [['Ventana de 5 h', 34], ['Semanal', 66]]);
  assert.equal(s.error, null);
  const err = newParseState();
  parseLine('claude', '{"type":"result","subtype":"error_during_execution","is_error":true,"result":"Claude AI usage limit reached"}', err);
  assert.match(err.error ?? '', /usage limit/);
});

test('Codex: hilo, mensajes, consumo y fallo', () => {
  const s = newParseState();
  parseLine('codex', '{"type":"thread.started","thread_id":"t-9"}', s);
  parseLine('codex', '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"Voy a leer el archivo."}}', s);
  parseLine('codex', '{"type":"item.completed","item":{"id":"item_1","type":"command_execution","aggregated_output":"x"}}', s);
  parseLine('codex', '{"type":"item.completed","item":{"id":"item_3","type":"agent_message","text":"Listo."}}', s);
  parseLine('codex', '{"type":"turn.completed","usage":{"input_tokens":55691,"output_tokens":227}}', s);
  assert.equal(s.sessionId, 't-9');
  assert.equal(s.text, 'Voy a leer el archivo.\n\nListo.');
  assert.equal(s.final, 'Listo.');
  assert.equal(s.outputTokens, 227);
  const f = newParseState();
  parseLine('codex', '{"type":"turn.failed","error":{"message":"You\'ve hit your usage limit"}}', f);
  assert.match(f.error ?? '', /usage limit/);
});

test('Antigravity: conversación, texto en vivo y resultado', () => {
  const s = newParseState();
  parseLine('gemini', '{"event":"init","conversation_id":"c-7","init":{}}', s);
  assert.equal(parseLine('gemini', '{"event":"step_update","step_update":{"conversation_id":"c-7","step_type":"agent_response","text_delta":"contraseña "}}', s), true);
  parseLine('gemini', '{"event":"step_update","step_update":{"conversation_id":"c-7","step_type":"agent_response","text_delta":"del cofre"}}', s);
  parseLine('gemini', '{"event":"result","result":{"conversation_id":"c-7","status":"SUCCESS","response":"contraseña del cofre\\n","usage":{"input_tokens":14420,"output_tokens":559}}}', s);
  assert.equal(s.text, 'contraseña del cofre');
  assert.equal(s.final, 'contraseña del cofre\n');
  assert.equal(s.sessionId, 'c-7');
  assert.equal(s.inputTokens, 14420);
  assert.equal(parseLine('gemini', 'no es json', s), false);
});

test('argumentos: lectura/escritura, sesión y seguridad por agente', () => {
  const base: AgentRequest = { agent: 'claude', cwd: 'C:\\p', prompt: 'hola', access: 'read' };
  const c = buildArgs(base);
  for (const f of ['-p', '--restricted', '--strict-mcp-config']) assert.ok(c.args.includes(f), f);
  assert.equal(c.args[c.args.indexOf('--permission-mode') + 1], 'plan');
  assert.equal(c.stdin, 'hola', 'las instrucciones viajan por stdin');
  assert.equal(buildArgs({ ...base, access: 'write', sessionId: 's' }).args.join(' ').includes('acceptEdits --resume s'), true);

  const x = buildArgs({ ...base, agent: 'codex', images: ['C:\\a.png'] });
  assert.equal(x.args[x.args.indexOf('-s') + 1], 'read-only');
  assert.ok(x.args.includes('approval_policy="never"'));
  assert.ok(x.args.join(' ').includes('-i C:\\a.png'));
  assert.equal(x.args.at(-1), '-');
  const xr = buildArgs({ ...base, agent: 'codex', access: 'write', sessionId: 't' }).args;
  assert.equal(xr[xr.indexOf('-s') + 1], 'workspace-write');
  assert.deepEqual(xr.slice(-3), ['resume', 't', '-']);

  const g = buildArgs({ ...base, agent: 'gemini', sessionId: 'c', addDirs: ['C:\\adj'] });
  assert.equal(g.stdin, null);
  assert.equal(g.args[g.args.indexOf('--mode') + 1], 'plan');
  assert.ok(g.args.includes('--sandbox'));
  assert.ok(g.args.join(' ').includes('--conversation c'));
  assert.ok(g.args.join(' ').includes('--add-dir C:\\adj'));
});

test('Gemini: solo comandos de lectura, sin posibilidad de encadenar otros', () => {
  const re = new RegExp(AGY_READONLY_COMMANDS.slice('regex:'.length));
  const allowed = [
    'dir',
    'dir C:\\x',
    'Get-ChildItem -Path "C:/Spooky/Prueba IA" -Force',
    'type hola.txt',
    'git status',
    'git log --oneline -5',
    'Get-Content -Raw hola.txt',
    'Get-ChildItem -Force -Recurse | Select-Object FullName, PSIsContainer, Length',
    'Get-ChildItem | Sort-Object Name | Format-Table',
  ];
  const blocked = [
    'dir & del x',
    'type a | more',
    'Get-ChildItem; Remove-Item x',
    'git push',
    'rm -rf x',
    'del x',
    'Get-Content x > y',
    'powershell -c $(Remove-Item x)',
    'git status && git push',
    'npm install',
    'dir\nrm x',
    'Get-ChildItem | Remove-Item',
    'Get-ChildItem | Where-Object { Remove-Item $_ }',
    'Get-ChildItem | ForEach-Object Delete',
    'Get-ChildItem | Set-Content x',
  ];
  for (const c of allowed) assert.ok(re.test(c), `debería permitirse: ${c}`);
  for (const c of blocked) assert.ok(!re.test(c), `debería bloquearse: ${c}`);
  const args = buildArgs({ agent: 'gemini', cwd: 'C:\\p', prompt: 'x', access: 'read' }).args;
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]!) as { permissions: { allow: string[] } };
  assert.deepEqual(settings.permissions.allow, [`command(${AGY_READONLY_COMMANDS})`]);
});

test('clasificación de errores', () => {
  assert.equal(classifyError('Claude AI usage limit reached|1796450400'), 'quota');
  assert.equal(classifyError('Error: Individual quota reached'), 'quota');
  assert.equal(classifyError('429 Too Many Requests'), 'quota');
  assert.equal(classifyError('Please sign in to view available models'), 'auth');
  assert.equal(classifyError('Not logged in · Please run /login'), 'auth');
  assert.equal(classifyError('getaddrinfo ENOTFOUND api.anthropic.com'), 'network');
  assert.equal(classifyError('algo raro'), 'other');
});

test('cuotas: agy usage y rate_limit_event de Claude', () => {
  const w = parseAgyUsage('Gemini Models\tWeekly Limit Remaining\t100%\t2026-12-12T04:23:42Z\nGemini Models\tFive Hour Limit Remaining\t72%\t2026-12-05T09:23:42Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t1970-01-01T00:00:00Z');
  assert.deepEqual(w.map((x) => [x.label, x.remainingPercent]), [['Semanal', 100], ['Ventana de 5 h', 72]]);
  assert.deepEqual(parseClaudeRateLimit(null), []);
});

test('instrucciones y acceso según el modo de supervisión', () => {
  assert.equal(accessFor('supervised', 'answer', true), 'read');
  assert.equal(accessFor('supervised', 'apply', true), 'write');
  assert.equal(accessFor('autonomous', 'answer', true), 'write');
  assert.equal(accessFor('autonomous', 'answer', false), 'read', 'sin carpeta nunca hay escritura');
  assert.equal(accessFor('audit', 'answer', true), 'read');
  const base = {
    agent: 'claude' as const,
    project: { name: 'Web', kind: 'software', instructions: 'Usar HTML puro', hasFolder: true },
    cwd: 'C:\\P\\Web',
    content: 'Crea index.html',
    attachments: [{ name: 'rúbrica.pdf', path: 'C:\\adj\\1.pdf' }],
    history: [],
  };
  const sup = buildPrompt({ ...base, mode: 'supervised', phase: 'answer', access: 'read' });
  assert.match(sup, /no crees, modifiques ni borres/);
  assert.match(sup, /Puedes inspeccionar el proyecto/, 'leer y listar sí está permitido');
  assert.ok(sup.includes(PROPOSAL_MARKER));
  assert.match(sup, /Usar HTML puro/);
  assert.match(sup, /rúbrica\.pdf: C:\\adj\\1\.pdf/);
  assert.match(buildPrompt({ ...base, mode: 'supervised', phase: 'apply', access: 'write' }), /APROBÓ el plan/);
  assert.match(buildPrompt({ ...base, mode: 'audit', phase: 'answer', access: 'read' }), /auditoría/);
  const long = buildPrompt({ ...base, mode: 'conversation', phase: 'answer', access: 'read', history: Array.from({ length: 40 }, (_, i) => ({ role: 'user' as const, author: null, content: `m${i} ${'x'.repeat(3000)}` })) });
  assert.ok(long.length < 25_000, 'historial recortado');
  assert.match(long, /m39/);
  assert.doesNotMatch(long, /m10 /);
  assert.deepEqual(extractProposal(`Plan:\n1. crear index.html\n${PROPOSAL_MARKER}`), { text: 'Plan:\n1. crear index.html', proposal: true });
});

// ---------- Trabajador de respuestas con un agente simulado ----------

interface FakeCall {
  req: AgentRequest;
}

function fakeRunner(behaviour: (req: AgentRequest, signal: AbortSignal, cb: Parameters<AgentRunner>[1]) => Promise<Partial<AgentResult>>) {
  const calls: FakeCall[] = [];
  const runner: AgentRunner = async (req, cb, signal) => {
    calls.push({ req });
    const r = await behaviour(req, signal, cb);
    return { ok: true, text: '', sessionId: null, inputTokens: 10, outputTokens: 5, costUsdEstimated: null, error: null, ...r };
  };
  return { runner, calls };
}

function setup(mode: 'supervised' | 'autonomous' | 'conversation' = 'supervised', withFolder = true) {
  const dir = makeTempDir('agents');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Demo IA', kind: 'software', createFolder: withFolder });
  if (mode !== 'supervised') updateProject(db, project.id, { supervisionMode: mode });
  const conv = createConversation(db, project.id);
  return { db, dir, project, conv, attachments: path.join(dir, 'attachments') };
}

test('responde en vivo, guarda la sesión y la retoma sin reenviar el historial', async () => {
  const { db, conv, attachments } = setup('conversation');
  const { runner, calls } = fakeRunner(async (_req, _s, cb) => {
    cb.onSession?.('ses-1');
    cb.onText?.('Hola');
    cb.onText?.('Hola, soy Claude');
    return { text: 'Hola, soy Claude', sessionId: 'ses-1' };
  });
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner });
  postUserMessage(db, conv.id, { content: 'Hola', agent: 'claude' }, attachments);
  await worker.tick();
  let msgs = listMessages(db, conv.id);
  assert.deepEqual(msgs.map((m) => [m.role, m.status, m.agent]), [['user', 'complete', 'claude'], ['assistant', 'complete', 'claude']]);
  assert.equal(msgs[1]?.content, 'Hola, soy Claude');
  assert.equal(msgs[1]?.author, 'Claude');
  assert.equal(msgs[0]?.reply?.status, 'succeeded');
  assert.equal(calls[0]?.req.access, 'read', 'modo conversación: solo lectura');
  assert.equal(calls[0]?.req.sessionId, null);

  postUserMessage(db, conv.id, { content: '¿Y ahora?', agent: 'claude' }, attachments);
  await worker.tick();
  assert.equal(calls[1]?.req.sessionId, 'ses-1', 'retoma la sesión');
  assert.doesNotMatch(calls[1]!.req.prompt, /Conversación previa/, 'sin historial: ahorro de tokens');

  // Otra IA en la misma conversación: sin sesión propia, recibe el historial.
  postUserMessage(db, conv.id, { content: 'Opina tú', agent: 'codex' }, attachments);
  await worker.tick();
  assert.equal(calls[2]?.req.agent, 'codex');
  assert.match(calls[2]!.req.prompt, /Conversación previa[\s\S]*Hola, soy Claude/);
  const runs = getRows<{ agent: string; status: string; input_tokens: number }>(db, 'SELECT agent, status, input_tokens FROM agent_runs ORDER BY started_at');
  assert.deepEqual(runs.map((r) => [r.agent, r.status]), [['claude', 'succeeded'], ['claude', 'succeeded'], ['codex', 'succeeded']]);
  msgs = listMessages(db, conv.id);
  assert.equal(msgs.length, 6);
  db.close();
});

test('supervisado: propone, el usuario aprueba y se aplica con escritura en la misma sesión', async () => {
  const { db, conv, attachments, project } = setup('supervised');
  const { runner, calls } = fakeRunner(async (req) => {
    if (req.access === 'read') return { text: `Crearé index.html con la portada.\n${PROPOSAL_MARKER}`, sessionId: 'ses-9' };
    fs.writeFileSync(path.join(req.cwd, 'index.html'), '<h1>Hola</h1>');
    return { text: 'Creé index.html.', sessionId: 'ses-9' };
  });
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner });
  postUserMessage(db, conv.id, { content: 'Haz la portada', agent: 'claude' }, attachments);
  await worker.tick();
  const proposal = listMessages(db, conv.id).at(-1)!;
  assert.equal(proposal.status, 'proposal');
  assert.doesNotMatch(proposal.content, /PROPUESTA/, 'la marca no se muestra');
  assert.equal(fs.existsSync(path.join(project.path!, 'index.html')), false, 'nada se escribe sin aprobación');

  approveProposal(db, proposal.id);
  assert.throws(() => approveProposal(db, proposal.id), /ya se aplicó/);
  await worker.tick();
  assert.equal(calls[1]?.req.access, 'write');
  assert.equal(calls[1]?.req.sessionId, 'ses-9');
  assert.match(calls[1]!.req.prompt, /APROBÓ/);
  assert.equal(fs.readFileSync(path.join(project.path!, 'index.html'), 'utf8'), '<h1>Hola</h1>');
  const msgs = listMessages(db, conv.id);
  assert.deepEqual(msgs.map((m) => m.status), ['complete', 'applied', 'complete', 'complete']);
  assert.ok(listEvents(db, project.id).some((e) => e.type === 'agent.applied'));
  db.close();
});

test('autónomo escribe directamente; sin carpeta, siempre solo lectura', async () => {
  const a = setup('autonomous');
  const fa = fakeRunner(async () => ({ text: 'ok' }));
  const wa = new ReplyWorker(a.db, { attachmentsDir: a.attachments, runner: fa.runner });
  postUserMessage(a.db, a.conv.id, { content: 'x', agent: 'gemini' }, a.attachments);
  await wa.tick();
  assert.equal(fa.calls[0]?.req.access, 'write');
  assert.equal(fa.calls[0]?.req.cwd, a.project.path);
  a.db.close();

  const b = setup('autonomous', false);
  const fb = fakeRunner(async () => ({ text: 'ok' }));
  const wb = new ReplyWorker(b.db, { attachmentsDir: b.attachments, runner: fb.runner });
  postUserMessage(b.db, b.conv.id, { content: 'x', agent: 'claude', attachments: [{ name: 'foto.png', mime: 'image/png', data: Buffer.from('png') }] }, b.attachments);
  await wb.tick();
  assert.equal(fb.calls[0]?.req.access, 'read');
  assert.ok(fb.calls[0]?.req.images?.[0]?.endsWith('.png'), 'la imagen conserva la extensión');
  assert.match(fb.calls[0]!.req.prompt, /foto\.png: /);
  b.db.close();
});

test('cuota agotada: mensaje claro, sin reintentos y registro del fallo', async () => {
  const { db, conv, attachments } = setup('conversation');
  const { runner } = fakeRunner(async (_r, _s, cb) => {
    cb.onQuota?.([{ label: 'Ventana de 5 h', remainingPercent: 0, resetsAt: null }]);
    return { ok: false, text: '', error: { kind: 'quota', message: 'Claude alcanzó su límite de uso.' } };
  });
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner });
  const sent = postUserMessage(db, conv.id, { content: 'hola', agent: 'claude' }, attachments);
  await worker.tick();
  const reply = listMessages(db, conv.id).at(-1)!;
  assert.equal(reply.status, 'error');
  assert.match(reply.content, /límite de uso/);
  assert.equal(getRow<{ status: string }>(db, 'SELECT status FROM tasks WHERE id = ?', sent.reply!.taskId)?.status, 'failed');
  assert.equal(getRow<{ error_kind: string }>(db, 'SELECT error_kind FROM agent_runs')?.error_kind, 'quota');
  assert.equal(loadQuota(db, 'claude')?.windows[0]?.remainingPercent, 0);
  db.close();
});

test('detener una respuesta en curso', async () => {
  const { db, conv, attachments } = setup('conversation');
  const { runner } = fakeRunner(
    (_r, signal) =>
      new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve({ ok: false, text: 'a medias', error: { kind: 'cancelled', message: 'Respuesta detenida.' } }));
      }),
  );
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner, heartbeatMs: 30 });
  const sent = postUserMessage(db, conv.id, { content: 'algo largo', agent: 'codex' }, attachments);
  const running = worker.tick()!;
  await new Promise((r) => setTimeout(r, 50));
  new TaskQueue(db).requestCancel(sent.reply!.taskId);
  await running;
  const reply = listMessages(db, conv.id).at(-1)!;
  assert.equal(reply.status, 'cancelled');
  assert.match(reply.content, /a medias[\s\S]*detenida/);
  assert.equal(getRow<{ status: string }>(db, 'SELECT status FROM tasks WHERE id = ?', sent.reply!.taskId)?.status, 'cancelled');
  db.close();
});

test('respeta IA desactivadas, la parada de emergencia y el límite de agentes simultáneos', async () => {
  const { db, conv, attachments } = setup('conversation');
  const { runner, calls } = fakeRunner(async () => {
    await new Promise((r) => setTimeout(r, 80));
    return { text: 'ok' };
  });
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner });

  setSetting(db, 'agents.disabled', ['codex']);
  const off = postUserMessage(db, conv.id, { content: 'x', agent: 'codex' }, attachments);
  await worker.tick();
  assert.equal(calls.length, 0);
  assert.equal(getRow<{ status: string }>(db, 'SELECT status FROM tasks WHERE id = ?', off.reply!.taskId)?.status, 'failed');

  setEmergencyStop(db, true, 'prueba');
  postUserMessage(db, conv.id, { content: 'y', agent: 'claude' }, attachments);
  assert.equal(worker.tick(), undefined, 'parada de emergencia: no se toma nada');
  setEmergencyStop(db, false, 'prueba');

  postUserMessage(db, conv.id, { content: 'z', agent: 'claude' }, attachments);
  const first = worker.tick();
  assert.equal(worker.tick(), undefined, 'máximo 1 agente a la vez por defecto');
  await first;
  await worker.tick();
  assert.equal(calls.length, 2);
  db.close();
});
