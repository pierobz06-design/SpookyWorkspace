import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { TaskQueue } from '../app/core/queue/taskQueue.ts';
import { indexEntity } from '../app/core/search.ts';
import { recentAudit } from '../app/core/security/audit.ts';
import { setSetting } from '../app/core/settings.ts';
import { setEmergencyStop } from '../app/core/system.ts';
import { buildApp, TOKEN_HEADER } from '../app/server/app.ts';
import { shouldIdleShutdown } from '../app/server/start.ts';
import { createProject } from '../app/workspace/projects.ts';
import { WorkspaceRuntime } from '../app/workspace/runtime.ts';
import { cleanupTemp, makeTempDir, makeTestDb, testConfig } from './helpers.ts';

after(cleanupTemp);

const TOKEN = 'token-de-prueba-suficientemente-largo';
const AUTH = { host: '127.0.0.1:4317', [TOKEN_HEADER]: TOKEN };

/** Interfaz falsa mínima para probar el servido de archivos sin depender de `npm run build`. */
function fakeWeb(dir: string): string {
  const web = path.join(dir, 'web');
  fs.mkdirSync(path.join(web, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>app</title>');
  fs.writeFileSync(path.join(web, 'assets', 'app-123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(web, 'theme-init.js'), '/* init */');
  fs.writeFileSync(path.join(dir, 'secreto.txt'), 'fuera de la web');
  return web;
}

function setup(options: { web?: boolean; onShutdownRequest?: () => void } = {}) {
  const dir = makeTempDir('api');
  const { db } = makeTestDb(dir);
  const app = buildApp({
    config: testConfig(dir),
    db,
    token: TOKEN,
    webDir: options.web ? fakeWeb(dir) : path.join(dir, 'sin-web'),
    ...(options.onShutdownRequest ? { onShutdownRequest: options.onShutdownRequest } : {}),
  });
  return { app, db, dir };
}

test('ajustes: lectura con valores por defecto y cambios validados', async () => {
  const { app, db } = setup();
  const initial = await app.inject({ method: 'GET', url: '/api/settings', headers: AUTH });
  assert.deepEqual(initial.json(), {
    theme: 'system',
    sidebarCollapsed: false,
    idleShutdownMinutes: 30,
    backupsRetention: 10,
    maxConcurrency: 1,
    projectsDefaultRoot: 'C:\\SpookyProjects',
    vscodeAutoOpen: false,
    agentsDefault: 'auto',
    agentsDisabled: [],
    agentsFailover: true,
    budgetDailyRuns: 60,
    budgetProjectDailyRuns: 0,
  });
  const changed = await app.inject({ method: 'PATCH', url: '/api/settings', headers: AUTH, payload: { theme: 'mixed', idleShutdownMinutes: 0 } });
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.json().theme, 'mixed');
  assert.equal(changed.json().idleShutdownMinutes, 0);
  for (const bad of [{ theme: 'rosa' }, { maxConcurrency: 4 }, { projectsDefaultRoot: 'C:\\' }, { idleShutdownMinutes: -1 }]) {
    const r = await app.inject({ method: 'PATCH', url: '/api/settings', headers: AUTH, payload: bad });
    assert.equal(r.statusCode, 400, JSON.stringify(bad));
  }
  const audited = recentAudit(db).filter((a) => a.action === 'settings.update');
  assert.equal(audited.length, 1, 'el cambio de funcionamiento se audita; el de tema no');
  await app.close();
  db.close();
});

test('inicio: vacío en una base nueva (sin datos inventados)', async () => {
  const { app, db } = setup();
  const r = await app.inject({ method: 'GET', url: '/api/home', headers: AUTH });
  assert.deepEqual(r.json(), { attention: [], inProgress: [], pendingCount: 0, recent: [] });
  await app.close();
  db.close();
});

test('inicio: refleja tareas reales, revisión y parada de emergencia', async () => {
  const { app, db } = setup();
  const q = new TaskQueue(db);
  const review = q.enqueue({ kind: 'demo', payload: { title: 'Enviar propuesta' }, idempotencyKey: 'r', resumePolicy: 'verify' }).task;
  q.lease('w', -1); // arrendamiento ya caducado
  q.recoverExpired();
  const running = q.enqueue({ kind: 'investigacion', payload: null, idempotencyKey: 'run' }).task;
  q.lease('codex');
  const done = q.enqueue({ kind: 'x', payload: { title: 'Informe listo' }, idempotencyKey: 'd' }).task;
  q.lease('claude');
  q.complete(done.id, 'claude');
  q.enqueue({ kind: 'espera', payload: null, idempotencyKey: 'p' });
  setEmergencyStop(db, true, 'prueba');

  const home = (await app.inject({ method: 'GET', url: '/api/home', headers: AUTH })).json();
  assert.deepEqual(home.attention.map((a: { type: string }) => a.type), ['emergency_stop', 'task_review']);
  assert.equal(home.attention[1].title, 'Enviar propuesta');
  assert.deepEqual(home.inProgress.map((w: { taskId: string; worker: string }) => [w.taskId, w.worker]), [[running.id, 'codex']]);
  assert.equal(home.pendingCount, 1);
  assert.deepEqual(home.recent.map((r: { title: string }) => r.title), ['Informe listo']);

  const reviewed = await app.inject({ method: 'POST', url: `/api/tasks/${review.id}/review`, headers: AUTH, payload: { decision: 'cancel' } });
  assert.equal(reviewed.json().status, 'cancelled');
  const again = await app.inject({ method: 'POST', url: `/api/tasks/${review.id}/review`, headers: AUTH, payload: { decision: 'retry' } });
  assert.equal(again.statusCode, 409, 'no se puede revisar dos veces');
  const cancel = await app.inject({ method: 'POST', url: `/api/tasks/${running.id}/cancel`, headers: AUTH, payload: {} });
  assert.equal(cancel.json().cancelRequested, true);
  const badId = await app.inject({ method: 'POST', url: '/api/tasks/../../x/cancel', headers: AUTH, payload: {} });
  assert.ok(badId.statusCode >= 400);
  await app.close();
  db.close();
});

test('búsqueda por API', async () => {
  const { app, db } = setup();
  indexEntity(db, 'proyecto', '1', 'Sistema de reservas', 'Agenda para consultorio');
  const r = await app.inject({ method: 'GET', url: '/api/search?q=reser', headers: AUTH });
  assert.equal(r.json().results[0].entityId, '1');
  const empty = await app.inject({ method: 'GET', url: '/api/search?q=', headers: AUTH });
  assert.deepEqual(empty.json().results, []);
  const tooLong = await app.inject({ method: 'GET', url: `/api/search?q=${'a'.repeat(300)}`, headers: AUTH });
  assert.equal(tooLong.statusCode, 400);
  await app.close();
  db.close();
});

test('interfaz: archivos públicos, rutas de la app protegidas y sin salir de la carpeta', async () => {
  const { app, db } = setup({ web: true });
  const asset = await app.inject({ method: 'GET', url: '/assets/app-123.js', headers: { host: '127.0.0.1' } });
  assert.equal(asset.statusCode, 200);
  assert.match(String(asset.headers['cache-control']), /immutable/);
  assert.match(String(asset.headers['content-type']), /javascript/);

  const pageNoAuth = await app.inject({ method: 'GET', url: '/proyectos', headers: { host: '127.0.0.1', accept: 'text/html' } });
  assert.equal(pageNoAuth.statusCode, 401);
  assert.match(pageNoAuth.body, /Sesión no válida/);

  const page = await app.inject({ method: 'GET', url: '/proyectos', headers: AUTH });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /<title>app<\/title>/);

  for (const url of ['/assets/../../secreto.txt', '/assets/%2e%2e/%2e%2e/secreto.txt', '/..%5csecreto.txt', '/assets/no-existe.js', '/secreto.txt']) {
    const r = await app.inject({ method: 'GET', url, headers: AUTH });
    assert.notEqual(r.statusCode, 200, url);
    assert.doesNotMatch(r.body, /fuera de la web/, url);
  }
  const apiMissing = await app.inject({ method: 'GET', url: '/api/no-existe', headers: AUTH });
  assert.equal(apiMissing.statusCode, 404);
  await app.close();
  db.close();
});

test('los avisos 502 y 503 llegan con su mensaje', async () => {
  const { app, db } = setup();
  const headers = AUTH;
  const c = (await app.inject({ method: 'POST', url: '/api/companies', headers, payload: { name: 'Empresa', website: 'https://no-existe.invalid' } })).json() as { id: string };
  const o = (await app.inject({ method: 'POST', url: '/api/opportunities', headers, payload: { companyId: c.id, title: 'Web' } })).json() as { id: string };
  const r = await app.inject({ method: 'POST', url: `/api/opportunities/${o.id}/messages/ai-draft`, headers, payload: {} });
  assert.equal(r.statusCode, 503);
  assert.match(r.json().error, /ayuda de IA no está disponible/);
  await app.close();
  db.close();
});

test('interfaz sin compilar: mensaje claro', async () => {
  const { app, db } = setup();
  const r = await app.inject({ method: 'GET', url: '/', headers: AUTH });
  assert.equal(r.statusCode, 503);
  assert.match(r.body, /npm run build/);
  await app.close();
  db.close();
});

test('cierre desde la interfaz: responde y luego avisa', async () => {
  let requested = 0;
  const { app, db } = setup({ onShutdownRequest: () => requested++ });
  const r = await app.inject({ method: 'POST', url: '/api/system/shutdown', headers: AUTH, payload: {} });
  assert.deepEqual(r.json(), { closing: true });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(requested, 1);
  await app.close();
  db.close();
});

test('proyectos por API: creación, imágenes y adjuntos aislados, rutas bloqueadas', async () => {
  const { app, db, dir } = setup();
  const root = path.join(dir, 'Proyectos');
  const badRoot = await app.inject({ method: 'PATCH', url: '/api/settings', headers: AUTH, payload: { projectsDefaultRoot: 'C:\\Windows' } });
  assert.equal(badRoot.statusCode, 400);
  await app.inject({ method: 'PATCH', url: '/api/settings', headers: AUTH, payload: { projectsDefaultRoot: root } });

  const created = await app.inject({ method: 'POST', url: '/api/projects', headers: AUTH, payload: { name: 'Demo API', kind: 'software', createFolder: true } });
  assert.equal(created.statusCode, 201);
  const p = created.json();
  fs.writeFileSync(path.join(p.path, 'icono.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

  const img = await app.inject({ method: 'GET', url: `/api/projects/${p.id}/image?path=icono.svg`, headers: AUTH });
  assert.equal(img.statusCode, 200);
  assert.match(String(img.headers['content-security-policy']), /sandbox/, 'un SVG no puede ejecutar código');

  const outside = await app.inject({ method: 'GET', url: `/api/projects/${p.id}/file?path=${encodeURIComponent('..\\..\\..')}`, headers: AUTH });
  assert.equal(outside.statusCode, 403);
  const openOutside = await app.inject({ method: 'POST', url: `/api/projects/${p.id}/open`, headers: AUTH, payload: { target: 'explorer', path: 'C:\\Windows' } });
  assert.equal(openOutside.statusCode, 403);

  const conv = (await app.inject({ method: 'POST', url: `/api/projects/${p.id}/conversations`, headers: AUTH, payload: {} })).json();
  const msg = await app.inject({
    method: 'POST',
    url: `/api/conversations/${conv.id}/messages`,
    headers: AUTH,
    payload: { content: 'Mira esto', attachments: [{ name: 'página.html', mime: 'text/html', data: Buffer.from('<script>alert(1)</script>').toString('base64') }] },
  });
  assert.equal(msg.statusCode, 201);
  const att = await app.inject({ method: 'GET', url: `/api/attachments/${msg.json().attachments[0].id}`, headers: AUTH });
  assert.match(String(att.headers['content-disposition']), /^attachment;.*filename\*=UTF-8''p%C3%A1gina\.html/);
  assert.match(String(att.headers['content-security-policy']), /sandbox/);
  assert.equal(att.headers['content-type'], 'application/octet-stream');
  const badB64 = await app.inject({ method: 'POST', url: `/api/conversations/${conv.id}/messages`, headers: AUTH, payload: { content: 'x', attachments: [{ name: 'a', mime: 'text/plain', data: '***' }] } });
  assert.equal(badB64.statusCode, 400);

  const home = (await app.inject({ method: 'GET', url: '/api/home', headers: AUTH })).json();
  assert.equal(home.pendingCount, 1, 'la respuesta al mensaje espera en la cola');

  const removed = await app.inject({ method: 'DELETE', url: `/api/projects/${p.id}`, headers: AUTH, payload: { confirmName: 'Demo API' } });
  assert.equal(removed.statusCode, 200);
  assert.ok(fs.existsSync(p.path), 'la carpeta del usuario se conserva');
  await app.close();
  db.close();
});

test('cierre por inactividad: solo sin uso y nunca con tareas en curso', () => {
  const base = { lastActivityMs: 0, nowMs: 31 * 60_000, idleMinutes: 30, runningTasks: 0 };
  assert.equal(shouldIdleShutdown(base), true);
  assert.equal(shouldIdleShutdown({ ...base, nowMs: 29 * 60_000 }), false);
  assert.equal(shouldIdleShutdown({ ...base, runningTasks: 1 }), false);
  assert.equal(shouldIdleShutdown({ ...base, idleMinutes: 0 }), false);
});

test('entregas académicas: la API acepta fechas reales y rechaza otros formatos', async () => {
  const { app, db } = setup();
  const p = createProject(db, { name: 'Tesis', kind: 'academic', createFolder: false });
  const post = (dueDate: string) => app.inject({ method: 'POST', url: `/api/projects/${p.id}/academic/deliveries`, headers: AUTH, payload: { title: 'Avance 1', dueDate } });
  assert.equal((await post('2026-12-30')).statusCode, 201);
  assert.equal((await post('30/12/2026')).statusCode, 400);
  await app.close();
  db.close();
});

test('quitar un proyecto: sin el nombre correcto no se detiene nada; con él se detienen sus comandos', async () => {
  const dir = makeTempDir('quitar');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const config = testConfig(dir);
  const workspace = new WorkspaceRuntime(db, config);
  const app = buildApp({ config, db, token: TOKEN, workspace, webDir: path.join(dir, 'sin-web') });
  const p = createProject(db, { name: 'Web', kind: 'software', createFolder: true });
  workspace.runner.start(p.id, { command: 'ping -n 60 127.0.0.1' });
  const remove = (confirmName: string) => app.inject({ method: 'DELETE', url: `/api/projects/${p.id}`, headers: AUTH, payload: { confirmName } });
  assert.equal((await remove('Otro')).statusCode, 400);
  assert.equal(workspace.runner.activeCount, 1);
  assert.equal((await remove('Web')).statusCode, 200);
  for (let i = 0; i < 100 && workspace.runner.activeCount; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(workspace.runner.activeCount, 0);
  await app.close();
  await workspace.dispose();
  db.close();
});
