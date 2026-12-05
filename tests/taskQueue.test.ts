import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { openDatabase } from '../app/core/db/database.ts';
import { backoffMs, LeaseLostError, TaskQueue, TaskQueueError } from '../app/core/queue/taskQueue.ts';
import { setEmergencyStop } from '../app/core/system.ts';
import { cleanupTemp, fakeClock, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const { db, file } = makeTestDb(makeTempDir('queue'));
  const clock = fakeClock();
  return { db, file, clock, q: new TaskQueue(db, { now: clock.now }) };
}

test('encolar es idempotente: la misma clave no duplica la tarea', () => {
  const { db, q } = setup();
  const a = q.enqueue({ kind: 'demo', payload: { n: 1 }, idempotencyKey: 'k1' });
  const b = q.enqueue({ kind: 'demo', payload: { n: 2 }, idempotencyKey: 'k1' });
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.task.id, a.task.id);
  assert.deepEqual(b.task.payload, { n: 1 });
  assert.throws(() => q.enqueue({ kind: 'otro', payload: null, idempotencyKey: 'k1' }), TaskQueueError);
  assert.equal(q.counts().pending, 1);
  db.close();
});

test('entrega por prioridad y antigüedad, y nunca la misma tarea a dos trabajadores', () => {
  const { db, q, clock } = setup();
  q.enqueue({ kind: 'x', payload: 1, idempotencyKey: 'baja' });
  clock.advance(1);
  q.enqueue({ kind: 'x', payload: 2, idempotencyKey: 'alta', priority: 10 });
  clock.advance(1);
  q.enqueue({ kind: 'x', payload: 3, idempotencyKey: 'baja2' });
  assert.equal(q.lease('w1')?.idempotencyKey, 'alta');
  assert.equal(q.lease('w2')?.idempotencyKey, 'baja');
  assert.equal(q.lease('w3')?.idempotencyKey, 'baja2');
  assert.equal(q.lease('w4'), undefined);
  db.close();
});

test('respeta la hora programada y el filtro por tipo', () => {
  const { db, q, clock } = setup();
  q.enqueue({ kind: 'a', payload: null, idempotencyKey: 'futura', runAt: new Date(clock.now().getTime() + 60_000) });
  q.enqueue({ kind: 'b', payload: null, idempotencyKey: 'otra' });
  assert.equal(q.lease('w', 1000, ['a']), undefined);
  clock.advance(60_000);
  assert.equal(q.lease('w', 1000, ['a'])?.idempotencyKey, 'futura');
  db.close();
});

test('fallo reintentable: espera exponencial y, sin intentos, queda fallida', () => {
  const { db, q, clock } = setup();
  const { task } = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'f', maxAttempts: 2 });
  q.lease('w');
  const after1 = q.fail(task.id, 'w', 'error de red');
  assert.equal(after1.status, 'pending');
  assert.equal(after1.lastError, 'error de red');
  assert.equal(q.lease('w'), undefined, 'aún en espera');
  clock.advance(backoffMs(1));
  assert.equal(q.lease('w')?.attempts, 2);
  const after2 = q.fail(task.id, 'w', 'otra vez');
  assert.equal(after2.status, 'failed');
  assert.ok(after2.finishedAt);
  db.close();
});

test('fallo no reintentable termina de inmediato', () => {
  const { db, q } = setup();
  const { task } = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'nr', maxAttempts: 5 });
  q.lease('w');
  assert.equal(q.fail(task.id, 'w', 'datos inválidos', { retryable: false }).status, 'failed');
  db.close();
});

test('un trabajador que perdió la tarea no puede completarla (evita duplicados)', () => {
  const { db, q, clock } = setup();
  const { task } = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'l' });
  q.lease('w1', 1000);
  clock.advance(1001);
  q.recoverExpired();
  q.lease('w2', 1000);
  assert.throws(() => q.complete(task.id, 'w1', 'viejo'), LeaseLostError);
  assert.equal(q.complete(task.id, 'w2', { ok: true }).status, 'succeeded');
  assert.deepEqual(q.get(task.id)?.result, { ok: true });
  db.close();
});

test('recuperación: "retry" se reanuda; "verify" espera revisión humana', () => {
  const { db, q, clock } = setup();
  const seguro = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'seguro', resumePolicy: 'retry' }).task;
  const sensible = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'enviar-cotizacion', resumePolicy: 'verify' }).task;
  q.lease('w', 1000);
  q.lease('w', 1000);
  clock.advance(1001);
  const r = q.recoverExpired();
  assert.deepEqual(r.requeued, [seguro.id]);
  assert.deepEqual(r.needsReview, [sensible.id]);
  assert.equal(q.get(sensible.id)?.status, 'needs_review');
  assert.equal(q.lease('w')?.id, seguro.id, 'la sensible no se entrega sola');
  assert.equal(q.lease('w'), undefined);
  assert.equal(q.resolveReview(sensible.id, 'mark_succeeded').status, 'succeeded');
  db.close();
});

test('cancelación: pendiente se cancela ya; en curso se detiene en el heartbeat', () => {
  const { db, q } = setup();
  const p = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'p' }).task;
  assert.equal(q.requestCancel(p.id).status, 'cancelled');
  const r = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'r' }).task;
  q.lease('w');
  assert.equal(q.heartbeat(r.id, 'w').continue, true);
  q.requestCancel(r.id);
  assert.equal(q.heartbeat(r.id, 'w').continue, false);
  assert.equal(q.acknowledgeCancel(r.id, 'w').status, 'cancelled');
  db.close();
});

test('parada de emergencia: no entrega tareas y pide detener las que están en curso', () => {
  const { db, q } = setup();
  const t = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'e1' }).task;
  q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'e2' });
  q.lease('w');
  setEmergencyStop(db, true, 'prueba', 'simulacro');
  assert.equal(q.lease('w2'), undefined);
  assert.equal(q.heartbeat(t.id, 'w').continue, false);
  setEmergencyStop(db, false, 'prueba');
  assert.ok(q.lease('w2'));
  db.close();
});

test('puntos de control: se guardan en orden y solo los guarda el dueño', () => {
  const { db, q } = setup();
  const t = q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'c' }).task;
  q.lease('w');
  assert.equal(q.saveCheckpoint(t.id, 'w', { paso: 1 }), 1);
  assert.equal(q.saveCheckpoint(t.id, 'w', { paso: 2 }), 2);
  assert.throws(() => q.saveCheckpoint(t.id, 'intruso', {}), LeaseLostError);
  assert.deepEqual(q.latestCheckpoint(t.id)?.data, { paso: 2 });
  db.close();
});

test('persistencia: el estado sobrevive a cerrar y reabrir la base (simula reinicio)', () => {
  const { db, file, clock } = setup();
  const q1 = new TaskQueue(db, { now: clock.now });
  const t = q1.enqueue({ kind: 'x', payload: { largo: true }, idempotencyKey: 'reinicio' }).task;
  q1.lease('proceso-viejo', 1000);
  q1.saveCheckpoint(t.id, 'proceso-viejo', { paso: 3 });
  db.close(); // "se apaga el PC"

  clock.advance(5000);
  const db2 = openDatabase(file);
  const q2 = new TaskQueue(db2, { now: clock.now });
  assert.deepEqual(q2.recoverExpired().requeued, [t.id]);
  const resumed = q2.lease('proceso-nuevo');
  assert.equal(resumed?.id, t.id);
  assert.equal(resumed?.attempts, 2);
  assert.deepEqual(q2.latestCheckpoint(t.id)?.data, { paso: 3 });
  assert.equal(path.basename(file), 'test.db');
  db2.close();
});

test('valida las entradas', () => {
  const { db, q } = setup();
  assert.throws(() => q.enqueue({ kind: '', payload: null, idempotencyKey: 'a' }), TaskQueueError);
  assert.throws(() => q.enqueue({ kind: 'x', payload: null, idempotencyKey: '' }), TaskQueueError);
  assert.throws(() => q.enqueue({ kind: 'x', payload: null, idempotencyKey: 'a', maxAttempts: 0 }), TaskQueueError);
  assert.equal(backoffMs(1), 5000);
  assert.equal(backoffMs(30), 15 * 60_000);
  db.close();
});
