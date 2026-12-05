import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { getRows } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { createConversation, postUserMessage } from '../app/workspace/conversations.ts';
import { createProject, getProject } from '../app/workspace/projects.ts';
import { extract, indexProject, indexProjectAsync, indexStatus, repoMap, searchCode } from '../app/workspace/repoIndex.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { WorkspaceRuntime } from '../app/workspace/runtime.ts';
import { cleanupTemp, makeTempDir, makeTestDb, testConfig } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const dir = makeTempDir('repo');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Tienda', kind: 'software', createFolder: true });
  const w = (rel: string, text: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(project.path!, rel)), { recursive: true });
    fs.writeFileSync(path.join(project.path!, rel), text);
  };
  return { db, dir, project, w };
}

test('extracción de símbolos e importaciones por lenguaje', () => {
  const ts = extract(
    'typescript',
    `import express from 'express';\nimport { db } from './db';\nexport class Carrito {}\nexport async function pagar(total: number) {}\nconst sumar = (a, b) => a + b;\nexport interface Producto { id: string }\napp.get('/api/productos', handler);\n`,
  );
  assert.deepEqual(ts.symbols.map((s) => [s.kind, s.name, s.line]), [
    ['class', 'Carrito', 3],
    ['function', 'pagar', 4],
    ['function', 'sumar', 5],
    ['type', 'Producto', 6],
    ['route', '/api/productos', 7],
  ]);
  assert.deepEqual(ts.imports, ['express', './db']);
  const py = extract('python', 'from flask import Flask\nimport os\n\nclass Pedido:\n    def total(self):\n        pass\n@app.route("/pedidos")\ndef listar():\n    pass\n');
  assert.deepEqual(py.symbols.map((s) => s.name), ['Pedido', 'total', '/pedidos', 'listar']);
  assert.deepEqual(py.imports, ['flask', 'os']);
  const java = extract('java', 'import java.util.List;\npublic class Cliente {\n  public String getNombre() {\n');
  assert.deepEqual(java.symbols.map((s) => s.name), ['Cliente', 'getNombre']);
  assert.deepEqual(extract(null, 'x').symbols, []);
});

test('índice completo: omite dependencias, secretos, enlaces y binarios en la búsqueda', () => {
  const { db, dir, project, w } = setup();
  w('src/carrito.ts', 'export class Carrito {\n  agregar() {}\n}\n// cálculo del descuento navideño\n');
  w('src/api.py', 'def listar_pedidos():\n    pass\n');
  w('node_modules/lib/index.js', 'export function noDebeAparecer() {}');
  w('.env', 'CLAVE_SECRETA=12345');
  w('logo.png', Buffer.from([0x89, 0x50, 0, 0, 1]));
  w('package-lock.json', '{}');
  fs.mkdirSync(path.join(dir, 'fuera'));
  fs.writeFileSync(path.join(dir, 'fuera', 'otro.ts'), 'export function externo() {}');
  fs.symlinkSync(path.join(dir, 'fuera'), path.join(project.path!, 'enlace'), 'junction');

  const r = indexProject(db, project);
  const paths = getRows<{ path: string }>(db, 'SELECT path FROM repo_files ORDER BY path').map((x) => x.path);
  assert.deepEqual(paths, ['logo.png', 'src/api.py', 'src/carrito.ts']);
  assert.equal(r.updated, 3);
  assert.equal(searchCode(db, project.id, 'noDebeAparecer').length, 0, 'node_modules excluido');
  assert.equal(searchCode(db, project.id, 'CLAVE_SECRETA').length, 0, '.env nunca se indexa');
  assert.equal(searchCode(db, project.id, 'externo').length, 0, 'no se siguen junctions');
  const hit = searchCode(db, project.id, 'descuento navideño')[0];
  assert.equal(hit?.path, 'src/carrito.ts');
  assert.equal(hit?.line, 4);
  assert.equal(searchCode(db, project.id, 'listar_pedidos')[0]?.path, 'src/api.py');
  const st = indexStatus(db, project.id);
  assert.equal(st.files, 3);
  assert.deepEqual(st.languages.map((l) => l.lang).sort(), ['python', 'typescript']);
  db.close();
});

test('índice incremental: solo reprocesa lo que cambió', () => {
  const { db, project, w } = setup();
  w('a.ts', 'export function uno() {}');
  w('b.ts', 'export function dos() {}');
  indexProject(db, project);
  const again = indexProject(db, project);
  assert.equal(again.updated, 0);
  assert.equal(again.unchanged, 2);
  w('a.ts', 'export function uno() {}\nexport function tres() {}');
  fs.rmSync(path.join(project.path!, 'b.ts'));
  const r = indexProject(db, project);
  assert.equal(r.updated, 1);
  assert.equal(r.removed, 1);
  assert.equal(searchCode(db, project.id, 'tres')[0]?.path, 'a.ts');
  assert.equal(searchCode(db, project.id, 'dos').length, 0);
  // Actualización puntual (la que usa el vigilante de cambios)
  w('c.ts', 'export class Nueva {}');
  assert.equal(indexProject(db, project, ['c.ts']).updated, 1);
  assert.equal(searchCode(db, project.id, 'Nueva')[0]?.path, 'c.ts');
  db.close();
});

test('mapa compacto del proyecto dentro del presupuesto', () => {
  const { db, project, w } = setup();
  for (let i = 0; i < 60; i++) w(`src/modulo${i}.ts`, `export function funcion${i}() {}\nexport class Clase${i} {}`);
  w('src/servidor.ts', "import express from 'express';\nimport { z } from 'zod';\nimport { util } from './util';\n");
  w('README.md', '# Tienda\n');
  indexProject(db, project);
  const map = repoMap(db, project.id, 1500)!;
  assert.ok(map.length <= 1700, `${map.length} caracteres`);
  assert.match(map, /62 archivos/);
  assert.match(map, /Dependencias externas usadas: (express, zod|zod, express)\./, 'sin las rutas locales');
  assert.match(map, /src\/modulo\d+\.ts \(2 l\.\): funcion\d+, Clase\d+/);
  assert.match(map, /y \d+ archivos más/);
  assert.equal(repoMap(db, 'no-existe'), null);
  db.close();
});

test('la IA recibe el mapa solo al empezar una sesión (después ya lo conoce)', async () => {
  const { db, dir, project, w } = setup();
  w('src/pagos.ts', 'export function cobrar() {}');
  const prompts: string[] = [];
  const runner: AgentRunner = async (req) => {
    prompts.push(req.prompt);
    return { ok: true, text: 'ok', sessionId: 'ses', inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null };
  };
  const att = path.join(dir, 'att');
  const worker = new ReplyWorker(db, { attachmentsDir: att, runner });
  const conv = createConversation(db, project.id);
  postUserMessage(db, conv.id, { content: '¿Dónde se cobra?', agent: 'claude' }, att);
  await worker.tick();
  postUserMessage(db, conv.id, { content: '¿Y ahora?', agent: 'claude' }, att);
  await worker.tick();
  assert.match(prompts[0]!, /Mapa del proyecto[\s\S]*src\/pagos\.ts.*cobrar/);
  assert.doesNotMatch(prompts[1]!, /Mapa del proyecto/, 'con sesión retomada no se reenvía');
  db.close();
});

test('los cambios guardados fuera de la app actualizan el índice solos', async () => {
  const { db, dir, project, w } = setup();
  const runtime = new WorkspaceRuntime(db, testConfig(dir));
  runtime.syncWatchers();
  await new Promise((r) => setTimeout(r, 200));
  w('nuevo.ts', 'export function desdeVSCode() {}');
  const end = Date.now() + 10_000;
  while (searchCode(db, project.id, 'desdeVSCode').length === 0) {
    if (Date.now() > end) throw new Error('el índice no se actualizó');
    runtime.watchers.flushAll();
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(searchCode(db, getProject(db, project.id).id, 'desdeVSCode')[0]?.path, 'nuevo.ts');
  await runtime.dispose();
  db.close();
});

test('la indexación de un proyecto grande no bloquea el servidor (§28)', async () => {
  const { db, project, w } = setup();
  for (let i = 0; i < 400; i++) w(`m${i % 20}/a${i}.ts`, Array.from({ length: 40 }, (_, j) => `export function f${i}_${j}() {}`).join('\n'));
  const { monitorEventLoopDelay } = await import('node:perf_hooks');
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  const r = await indexProjectAsync(db, project);
  h.disable();
  assert.equal(r.updated, 400);
  const maxBlockMs = h.max / 1e6;
  assert.ok(maxBlockMs < 400, `bloqueo máximo del bucle de eventos: ${maxBlockMs.toFixed(0)} ms`);
  assert.equal(searchCode(db, project.id, 'f399_39')[0]?.path, 'm19/a399.ts');
  db.close();
});
