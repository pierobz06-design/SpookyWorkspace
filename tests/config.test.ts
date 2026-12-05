import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { HOST, loadConfig, ROOT_DIR } from '../app/core/config.ts';

test('producción es el entorno por defecto y usa sus propias carpetas', () => {
  const c = loadConfig({ argv: [], env: {} });
  assert.equal(c.env, 'production');
  assert.equal(c.port, 4317);
  assert.equal(c.dbPath, path.join(ROOT_DIR, 'data', 'production', 'spooky.db'));
  assert.equal(c.backupsDir, path.join(ROOT_DIR, 'backups', 'production'));
});

test('los entornos no comparten base de datos', () => {
  const dbs = (['production', 'development', 'test'] as const).map((e) => loadConfig({ argv: [`--env=${e}`], env: {} }).dbPath);
  assert.equal(new Set(dbs).size, 3);
});

test('el argumento tiene prioridad sobre la variable de entorno', () => {
  const c = loadConfig({ argv: ['--env=development', '--port=5000'], env: { SPOOKY_ENV: 'production', SPOOKY_PORT: '6000' } });
  assert.equal(c.env, 'development');
  assert.equal(c.port, 5000);
});

test('rechaza entornos y puertos no válidos', () => {
  assert.throws(() => loadConfig({ argv: ['--env=staging'], env: {} }));
  assert.throws(() => loadConfig({ argv: ['--port=70000'], env: {} }));
  assert.throws(() => loadConfig({ argv: ['--port=abc'], env: {} }));
});

test('el servidor solo escucha en la interfaz local', () => {
  assert.equal(HOST, '127.0.0.1');
  assert.equal(loadConfig({ argv: [], env: { SPOOKY_HOST: '0.0.0.0' } }).host, '127.0.0.1');
});
