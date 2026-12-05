import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { StaticFiles } from '../app/server/static.ts';
import { cleanupTemp, makeTempDir } from './helpers.ts';

after(cleanupTemp);

test('si la interfaz se recompila con la app abierta, se entrega la versión nueva (no la guardada en memoria)', () => {
  const dir = makeTempDir('static');
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<script src="/assets/index-viejo.js"></script>');
  fs.writeFileSync(path.join(dir, 'assets', 'Memory-viejo.js'), 'viejo');
  const files = new StaticFiles(dir);
  assert.match(files.index()!.body.toString(), /index-viejo/);
  assert.equal(files.get('/assets/Memory-viejo.js')!.body.toString(), 'viejo');

  // Recompilación: cambian los nombres de los archivos y se borran los anteriores.
  fs.writeFileSync(path.join(dir, 'index.html'), '<script src="/assets/index-nuevo-mas-largo.js"></script>');
  fs.rmSync(path.join(dir, 'assets', 'Memory-viejo.js'));
  fs.writeFileSync(path.join(dir, 'assets', 'Memory-nuevo.js'), 'nuevo');
  assert.match(files.index()!.body.toString(), /index-nuevo/);
  assert.equal(files.get('/assets/Memory-viejo.js'), null, 'un archivo borrado ya no se entrega desde la memoria');
  assert.equal(files.get('/assets/Memory-nuevo.js')!.body.toString(), 'nuevo');
});
