import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, test } from 'node:test';
import { getRow, openDatabase, run } from '../app/core/db/database.ts';
import { migrate } from '../app/core/db/migrations.ts';
import { TaskQueue } from '../app/core/queue/taskQueue.ts';
import { recentAudit } from '../app/core/security/audit.ts';
import { buildApp, SESSION_COOKIE, TOKEN_HEADER } from '../app/server/app.ts';
import { readRuntime, runtimeFile, writeRuntime } from '../app/server/runtime.ts';
import { AlreadyRunningError, startServer } from '../app/server/start.ts';
import { createConversation } from '../app/workspace/conversations.ts';
import { writerBusy } from '../app/workspace/editGuard.ts';
import { createProject } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb, testConfig } from './helpers.ts';

after(cleanupTemp);

const TOKEN = 'token-de-prueba-suficientemente-largo';
const LOCAL = { host: '127.0.0.1:4317' };

function setup() {
  const dir = makeTempDir('srv');
  const { db } = makeTestDb(dir);
  const app = buildApp({ config: testConfig(dir), db, token: TOKEN });
  return { app, db };
}

test('health es público y lleva cabeceras de seguridad', async () => {
  const { app, db } = setup();
  const r = await app.inject({ method: 'GET', url: '/api/health', headers: LOCAL });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json(), { status: 'ok' });
  assert.match(String(r.headers['content-security-policy']), /default-src 'self'/);
  assert.equal(r.headers['x-frame-options'], 'DENY');
  assert.equal(r.headers['cache-control'], 'no-store');
  await app.close();
  db.close();
});

test('sin token se rechaza y queda auditado', async () => {
  const { app, db } = setup();
  const r = await app.inject({ method: 'GET', url: '/api/system/status', headers: LOCAL });
  assert.equal(r.statusCode, 401);
  const wrong = await app.inject({ method: 'GET', url: '/api/system/status', headers: { ...LOCAL, [TOKEN_HEADER]: 'otro' } });
  assert.equal(wrong.statusCode, 401);
  assert.ok(recentAudit(db).some((a) => a.action === 'http.denied' && a.outcome === 'denied'));
  await app.close();
  db.close();
});

test('rechaza hosts ajenos (DNS rebinding) y orígenes externos', async () => {
  const { app, db } = setup();
  const evil = await app.inject({ method: 'GET', url: '/api/health', headers: { host: 'atacante.com' } });
  assert.equal(evil.statusCode, 403);
  const cross = await app.inject({
    method: 'POST',
    url: '/api/system/emergency-stop',
    headers: { ...LOCAL, [TOKEN_HEADER]: TOKEN, origin: 'https://atacante.com' },
    payload: {},
  });
  assert.equal(cross.statusCode, 403);
  const site = await app.inject({
    method: 'POST',
    url: '/api/system/resume',
    headers: { ...LOCAL, [TOKEN_HEADER]: TOKEN, 'sec-fetch-site': 'cross-site' },
    payload: {},
  });
  assert.equal(site.statusCode, 403);
  await app.close();
  db.close();
});

test('el enlace de sesión crea una cookie segura y la cookie autentica', async () => {
  const { app, db } = setup();
  const bad = await app.inject({ method: 'GET', url: '/auth/session?t=malo', headers: LOCAL });
  assert.equal(bad.statusCode, 401);
  const ok = await app.inject({ method: 'GET', url: `/auth/session?t=${TOKEN}`, headers: LOCAL });
  assert.equal(ok.statusCode, 303);
  const cookie = String(ok.headers['set-cookie']);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const status = await app.inject({ method: 'GET', url: '/api/system/status', headers: { ...LOCAL, cookie: `${SESSION_COOKIE}=${TOKEN}` } });
  assert.equal(status.statusCode, 200);
  assert.equal(status.json().env, 'test');
  assert.equal(status.json().emergencyStop, false);
  await app.close();
  db.close();
});

test('parada de emergencia por API: valida datos, cambia estado y audita', async () => {
  const { app, db } = setup();
  const auth = { ...LOCAL, [TOKEN_HEADER]: TOKEN, origin: 'http://127.0.0.1:4317' };
  const invalid = await app.inject({ method: 'POST', url: '/api/system/emergency-stop', headers: auth, payload: { extra: 1 } });
  assert.equal(invalid.statusCode, 400);
  const stop = await app.inject({ method: 'POST', url: '/api/system/emergency-stop', headers: auth, payload: { reason: 'prueba' } });
  assert.equal(stop.statusCode, 200);
  const st = await app.inject({ method: 'GET', url: '/api/system/status', headers: auth });
  assert.equal(st.json().emergencyStop, true);
  await app.inject({ method: 'POST', url: '/api/system/resume', headers: auth, payload: {} });
  const actions = recentAudit(db).map((a) => a.action);
  assert.ok(actions.includes('system.emergency_stop') && actions.includes('system.resume'));
  await app.close();
  db.close();
});

test('copias por API', async () => {
  const { app, db } = setup();
  const auth = { ...LOCAL, [TOKEN_HEADER]: TOKEN };
  const created = await app.inject({ method: 'POST', url: '/api/system/backups', headers: auth, payload: { label: 'api' } });
  assert.equal(created.statusCode, 201);
  const list = await app.inject({ method: 'GET', url: '/api/system/backups', headers: auth });
  assert.equal(list.json().backups.length, 1);
  assert.equal(list.json().backups[0].file, undefined, 'no expone rutas internas');
  await app.close();
  db.close();
});

test('arranque real: escucha en 127.0.0.1, rápido, instancia única y limpieza al cerrar', async () => {
  const dir = makeTempDir('real');
  const config = testConfig(dir);
  const server = await startServer(config);
  try {
    assert.ok(server.startupMs < 1000, `arranque en ${server.startupMs} ms`);
    const addr = server.app.server.address();
    assert.ok(addr && typeof addr === 'object' && addr.address === '127.0.0.1');
    assert.equal(readRuntime(config.dataDir)?.pid, process.pid);

    const res = await fetch(`http://127.0.0.1:${server.port}/api/system/status`, { headers: { [TOKEN_HEADER]: server.token } });
    assert.equal(res.status, 200);

    // Simula otra instancia viva con un archivo de ejecución de otro proceso (el padre de este).
    const own = readRuntime(config.dataDir)!;
    writeRuntime(config.dataDir, { ...own, pid: process.ppid });
    await assert.rejects(startServer(config), AlreadyRunningError);
    writeRuntime(config.dataDir, own);
  } finally {
    await server.stop('fin de prueba');
  }
  assert.equal(fs.existsSync(runtimeFile(config.dataDir)), false);
});

test('un archivo de ejecución huérfano (cierre brusco) no impide arrancar', async () => {
  const dir = makeTempDir('huerfano');
  const config = testConfig(dir);
  fs.mkdirSync(config.dataDir, { recursive: true });
  writeRuntime(config.dataDir, { pid: 999_999, port: 1, token: 'x', startedAt: '', version: '' });
  const server = await startServer(config);
  await server.stop();
});

test('tras un corte: se recuperan las tareas y se cierran respuestas y ejecuciones a medias', async () => {
  const dir = makeTempDir('corte');
  const config = testConfig(dir);
  fs.mkdirSync(config.dataDir, { recursive: true });
  const db = openDatabase(config.dbPath);
  migrate(db);
  const q = new TaskQueue(db);
  const task = q.enqueue({ kind: 'chat.reply', payload: null, idempotencyKey: 'k' }).task;
  q.lease('anterior', 120_000);
  const p = createProject(db, { name: 'Web', kind: 'software', createFolder: false });
  const conv = createConversation(db, p.id);
  run(db, "INSERT INTO messages (id, conversation_id, role, content, created_at, status) VALUES ('m', ?, 'assistant', 'Iba por', '2026-12-01', 'streaming')", conv.id);
  run(db, "INSERT INTO agent_runs (id, project_id, agent, access, status, started_at) VALUES ('r', ?, 'claude', 'write', 'running', '2026-12-01')", p.id);
  db.close();
  // El pid está vivo (es el proceso padre), pero nadie escucha en ese puerto.
  writeRuntime(config.dataDir, { pid: process.ppid, port: 1, token: 'x', startedAt: '', version: '' });
  const server = await startServer(config);
  try {
    assert.equal(new TaskQueue(server.db).get(task.id)?.status, 'pending');
    assert.equal(writerBusy(server.db, p.id), false);
    const m = getRow<{ status: string; content: string }>(server.db, "SELECT status, content FROM messages WHERE id = 'm'")!;
    assert.equal(m.status, 'cancelled');
    assert.match(m.content, /^Iba por\n\n— Respuesta interrumpida/);
  } finally {
    await server.stop();
  }
});
