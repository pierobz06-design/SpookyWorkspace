import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { ROOT_DIR } from '../app/core/config.ts';
import { getRow, getRows } from '../app/core/db/database.ts';
import { search } from '../app/core/search.ts';
import { listRoots } from '../app/core/security/authorizedRoots.ts';
import { setSetting } from '../app/core/settings.ts';
import { createConversation, listConversations, listMessages, postUserMessage, DEFAULT_TITLE } from '../app/workspace/conversations.ts';
import { listEvents } from '../app/workspace/events.ts';
import { listDir, readProjectFile } from '../app/workspace/files.ts';
import { gitDiff, gitStatus, detectGit } from '../app/workspace/git.ts';
import {
  createProject,
  exportProject,
  folderNameFor,
  getProject,
  importProject,
  listProjects,
  ProjectError,
  removeProject,
  updateProject,
} from '../app/workspace/projects.ts';
import { OutputDecoder } from '../app/workspace/decode.ts';
import { addCommand, CommandRunner, extractPreviewUrls, listCommands } from '../app/workspace/runner.ts';
import { isIgnoredChange, ProjectWatchers } from '../app/workspace/watcher.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const dir = makeTempDir('ws');
  const { db } = makeTestDb(dir);
  const projectsRoot = path.join(dir, 'SpookyProjects');
  setSetting(db, 'projects.defaultRoot', projectsRoot);
  return { db, dir, projectsRoot, attachments: path.join(dir, 'attachments') };
}

const rejects = (fn: () => unknown, status: number, pattern?: RegExp) =>
  assert.throws(fn, (e: unknown) => e instanceof ProjectError && e.statusCode === status && (!pattern || pattern.test(e.message)));

async function waitFor(check: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('tiempo agotado');
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('nombre de carpeta legible y válido en Windows', () => {
  assert.equal(folderNameFor('  Sistema de reservas: v2?  '), 'Sistema de reservas v2');
  assert.equal(folderNameFor('Tesis "final".'), 'Tesis final');
  assert.throws(() => folderNameFor('CON'), ProjectError);
  assert.throws(() => folderNameFor('???'), ProjectError);
});

test('crear proyecto con carpeta: crea solo la carpeta, la autoriza y lo registra', () => {
  const { db, projectsRoot } = setup();
  assert.equal(fs.existsSync(projectsRoot), false, 'la ubicación aún no existe (no se crean carpetas innecesarias)');
  const p = createProject(db, { name: 'Sistema de reservas', kind: 'software', description: 'Agenda para consultorio', createFolder: true });
  assert.equal(p.path, path.join(projectsRoot, 'Sistema de reservas'));
  assert.equal(p.origin, 'created');
  assert.equal(p.supervisionMode, 'supervised', 'supervisado por defecto para modificaciones (§36)');
  assert.deepEqual(fs.readdirSync(p.path!), [], 'sin estructura ni framework elegidos de antemano (§32)');
  assert.ok(listRoots(db).some((r) => r.path === projectsRoot));
  assert.equal(listEvents(db, p.id)[0]?.type, 'project.created');
  assert.equal(search(db, 'consultorio')[0]?.entityId, p.id);

  rejects(() => createProject(db, { name: 'Sistema de reservas', kind: 'software', createFolder: true }), 409, /Importar/);
  createProject(db, { name: 'Otro', kind: 'software', createFolder: true });
  assert.equal(listRoots(db).length, 1, 'la carpeta de proyectos se autoriza una sola vez');
  db.close();
});

test('proyecto de conversación o investigación sin carpeta', () => {
  const { db, projectsRoot } = setup();
  const p = createProject(db, { name: 'Investigar mercado', kind: 'research', createFolder: false });
  assert.equal(p.path, null);
  assert.equal(p.folderExists, null);
  assert.equal(fs.existsSync(projectsRoot), false);
  db.close();
});

test('la ubicación de proyectos no puede ser un disco, el sistema ni los datos internos', () => {
  const { db } = setup();
  for (const bad of ['C:\\', 'C:\\Windows\\Proyectos', path.join(ROOT_DIR, 'data', 'x')]) {
    setSetting(db, 'projects.defaultRoot', bad);
    assert.throws(() => createProject(db, { name: 'X', kind: 'general', createFolder: true }), ProjectError, bad);
  }
  db.close();
});

test('importar carpeta existente: autoriza solo esa carpeta y detecta su contenido', () => {
  const { db, dir } = setup();
  const folder = path.join(dir, 'mi-app');
  fs.mkdirSync(path.join(folder, '.git'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'package.json'), '{}');
  const p = importProject(db, { path: folder, kind: 'software' });
  assert.equal(p.name, 'mi-app');
  assert.equal(p.origin, 'imported');
  assert.ok(listRoots(db).some((r) => r.path === folder));
  assert.deepEqual(listEvents(db, p.id)[0]?.details, { git: true, packageJson: true, entries: 2 });
  rejects(() => importProject(db, { path: folder, kind: 'software' }), 409);
  rejects(() => importProject(db, { path: path.join(dir, 'no-existe'), kind: 'software' }), 400);
  assert.throws(() => importProject(db, { path: 'C:\\', kind: 'software' }));
  assert.throws(() => importProject(db, { path: ROOT_DIR, kind: 'software' }), /datos internos/, 'no se puede importar una carpeta que contiene los datos de la app');
  assert.throws(() => importProject(db, { path: 'relativa', kind: 'software' }));
  db.close();
});

test('editar, cambiar supervisión y archivar dejan historial', () => {
  const { db } = setup();
  const p = createProject(db, { name: 'Tesis', kind: 'academic', createFolder: false });
  updateProject(db, p.id, { name: 'Tesis de grado', instructions: 'Usar APA 7', supervisionMode: 'learning' });
  updateProject(db, p.id, { status: 'archived' });
  const types = listEvents(db, p.id).map((e) => e.type);
  for (const t of ['project.renamed', 'project.instructions', 'project.supervision', 'project.status']) assert.ok(types.includes(t), t);
  assert.equal(listProjects(db).length, 0);
  assert.equal(listProjects(db, { status: 'archived' })[0]?.name, 'Tesis de grado');
  assert.equal(listProjects(db, { status: 'archived', q: 'grado' }).length, 1);
  assert.equal(listProjects(db, { status: 'archived', q: '%' }).length, 0, 'los comodines de SQL se tratan como texto');
  db.close();
});

test('archivos: lista ordenada, texto, binarios y bloqueo de rutas fuera del proyecto', () => {
  const { db, dir } = setup();
  const p = createProject(db, { name: 'Web', kind: 'software', createFolder: true });
  fs.mkdirSync(path.join(p.path!, 'src'));
  fs.mkdirSync(path.join(p.path!, 'node_modules'));
  fs.writeFileSync(path.join(p.path!, 'src', 'app.ts'), '\uFEFFconsole.log("hola");\n');
  fs.writeFileSync(path.join(p.path!, 'README.md'), '# Web');
  fs.writeFileSync(path.join(p.path!, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(p.path!, 'datos.bin'), Buffer.from([1, 0, 2, 0]));
  fs.writeFileSync(path.join(dir, 'secreto.txt'), 'fuera');

  const root = listDir(p);
  assert.deepEqual(root.entries.map((e) => e.name), ['node_modules', 'src', 'datos.bin', 'logo.png', 'README.md']);
  assert.equal(root.entries[0]?.heavy, true);
  assert.deepEqual(listDir(p, 'src').entries.map((e) => e.path), ['src/app.ts']);

  const text = readProjectFile(p, 'src/app.ts');
  assert.equal(text.kind, 'text');
  assert.equal(text.kind === 'text' && text.content, 'console.log("hola");\n', 'sin BOM');
  assert.equal(readProjectFile(p, 'logo.png').kind, 'image');
  assert.equal(readProjectFile(p, 'datos.bin').kind, 'binary');

  rejects(() => readProjectFile(p, '../../secreto.txt'), 403);
  rejects(() => listDir(p, 'C:\\Windows'), 403);
  fs.symlinkSync(dir, path.join(p.path!, 'atajo'), 'junction');
  rejects(() => readProjectFile(p, 'atajo/secreto.txt'), 403);
  rejects(() => readProjectFile(p, 'no-existe.txt'), 404);
  db.close();
});

test('chat: guarda mensajes y adjuntos y deja la respuesta en cola hasta que haya agentes', () => {
  const { db, attachments } = setup();
  const p = createProject(db, { name: 'Curso', kind: 'academic', createFolder: false });
  const c = createConversation(db, p.id);
  assert.equal(c.title, DEFAULT_TITLE);
  const m = postUserMessage(db, c.id, { content: 'Analiza la rúbrica adjunta', attachments: [{ name: '..\\rúbrica.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4') }] }, attachments);
  assert.equal(m.role, 'user');
  assert.equal(m.attachments[0]?.name, 'rúbrica.pdf', 'nombre saneado');
  assert.equal(m.reply?.status, 'pending');
  const stored = getRow<{ sha256: string }>(db, 'SELECT sha256 FROM attachments WHERE id = ?', m.attachments[0]!.id);
  assert.equal(stored?.sha256.length, 64);
  assert.ok(fs.existsSync(path.join(attachments, p.id, `${m.attachments[0]!.id}.pdf`)), 'se conserva la extensión');

  const conv = listConversations(db, p.id)[0]!;
  assert.equal(conv.title, 'Analiza la rúbrica adjunta', 'título automático con el primer mensaje');
  assert.equal(conv.waitingReplies, 1);
  const task = getRow<{ kind: string; status: string }>(db, 'SELECT kind, status FROM tasks WHERE id = ?', m.reply!.taskId);
  assert.deepEqual({ ...task }, { kind: 'chat.reply', status: 'pending' });
  assert.equal(search(db, 'rubrica')[0]?.entityId, `${p.id}:${c.id}:${m.id}`);

  rejects(() => postUserMessage(db, c.id, { content: '   ' }, attachments), 400);
  rejects(() => postUserMessage(db, c.id, { content: 'x', attachments: [{ name: 'grande.zip', mime: 'application/zip', data: Buffer.alloc(16 * 1024 * 1024) }] }, attachments), 413);
  assert.equal(listMessages(db, c.id).length, 1, 'un mensaje rechazado no deja rastro');
  db.close();
});

test('quitar proyecto: exige el nombre, conserva los archivos y limpia todo lo demás', () => {
  const { db, dir, attachments } = setup();
  const folder = path.join(dir, 'importado');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'trabajo.docx'), 'contenido del usuario');
  const p = importProject(db, { path: folder, kind: 'document' });
  const c = createConversation(db, p.id);
  const m = postUserMessage(db, c.id, { content: 'hola', attachments: [{ name: 'a.txt', mime: 'text/plain', data: Buffer.from('a') }] }, attachments);

  const exported = exportProject(db, p.id) as { conversations: { messages: unknown[] }[] };
  assert.equal(exported.conversations[0]?.messages.length, 1);

  rejects(() => removeProject(db, p.id, 'otro nombre', attachments), 400);
  removeProject(db, p.id, 'importado', attachments);
  assert.equal(fs.readFileSync(path.join(folder, 'trabajo.docx'), 'utf8'), 'contenido del usuario', 'los archivos del usuario no se tocan');
  assert.equal(getRows(db, 'SELECT * FROM conversations').length, 0);
  assert.equal(getRow<{ status: string }>(db, 'SELECT status FROM tasks WHERE id = ?', m.reply!.taskId)?.status, 'cancelled');
  assert.equal(listRoots(db).some((r) => r.path === folder), false, 'se retira el permiso de la carpeta');
  assert.equal(fs.existsSync(path.join(attachments, p.id)), false);
  assert.deepEqual(search(db, 'hola'), []);
  rejects(() => getProject(db, p.id), 404);
  db.close();
});

test('vigilante: detecta cambios guardados fuera de la app e ignora carpetas pesadas', async () => {
  const { db } = setup();
  const p = createProject(db, { name: 'Vigilado', kind: 'software', createFolder: true });
  const watchers = new ProjectWatchers(db);
  const seen: string[][] = [];
  watchers.on('changed', (_id, files) => seen.push(files));
  assert.ok(watchers.watch(p));
  fs.mkdirSync(path.join(p.path!, 'node_modules'));
  fs.writeFileSync(path.join(p.path!, 'node_modules', 'x.js'), '1');
  fs.writeFileSync(path.join(p.path!, 'index.html'), '<h1>hola</h1>');
  await waitFor(() => {
    watchers.flushAll();
    return seen.some((f) => f.includes('index.html'));
  });
  assert.ok(!seen.flat().some((f) => f.includes('node_modules')));
  assert.ok(listEvents(db, p.id).some((e) => e.type === 'files.changed'));
  watchers.dispose();
  assert.equal(watchers.size, 0);
  assert.ok(isIgnoredChange('src/~$documento.docx'));
  assert.ok(!isIgnoredChange('src/app.ts'));
  db.close();
});

test('ejecución: sin bloquear, con salida, código de error, detención y vista previa', async () => {
  const { db } = setup();
  const p = createProject(db, { name: 'Ejecutable', kind: 'software', createFolder: true });
  const runner = new CommandRunner(db);

  const ok = runner.start(p.id, { command: 'echo ñandú && echo Servidor en http://localhost:5173/' });
  assert.equal(ok.status, 'running', 'devuelve el control de inmediato');
  await waitFor(() => runner.get(ok.id).status !== 'running');
  const done = runner.get(ok.id);
  assert.equal(done.status, 'succeeded');
  assert.match(done.output, /ñandú/, 'salida en UTF-8');
  assert.deepEqual(done.previewUrls, ['http://localhost:5173/']);

  const bad = runner.start(p.id, { command: 'exit 3' });
  await waitFor(() => runner.get(bad.id).status !== 'running');
  assert.equal(runner.get(bad.id).status, 'failed');
  assert.equal(runner.get(bad.id).exitCode, 3);

  const long = runner.start(p.id, { command: 'ping -n 30 127.0.0.1' });
  assert.equal(runner.activeCount, 1);
  await runner.stop(long.id);
  await waitFor(() => runner.get(long.id).status !== 'running');
  assert.equal(runner.get(long.id).status, 'stopped');

  const saved = addCommand(db, p.id, 'Saludo', 'echo hola');
  assert.equal(listCommands(db, p.id).length, 1);
  const fromSaved = runner.start(p.id, { commandId: saved.id });
  assert.equal(fromSaved.command, 'echo hola');
  await waitFor(() => runner.get(fromSaved.id).status !== 'running');
  assert.throws(() => addCommand(db, p.id, 'x', 'echo a\necho b'), ProjectError);
  assert.equal(runner.list(p.id).length, 4);
  assert.ok(listEvents(db, p.id).some((e) => e.type === 'command.finished'));

  // Un cierre brusco deja ejecuciones "en curso": al arrancar se marcan como interrumpidas.
  db.exec(`UPDATE command_runs SET status = 'running' WHERE id = '${ok.id}'`);
  assert.equal(new CommandRunner(db).recoverInterrupted(), 1);
  await runner.dispose();
  db.close();
});

test('decodificador: UTF-8 cortado entre fragmentos y salida OEM 850 de cmd', () => {
  const d = new OutputDecoder();
  const bytes = Buffer.from('añadir ✓', 'utf8');
  assert.equal(d.write(bytes.subarray(0, 2)) + d.write(bytes.subarray(2, 9)) + d.write(bytes.subarray(9)) + d.end(), 'añadir ✓');
  assert.equal(new OutputDecoder().write(Buffer.from([0xa4, 0x61, 0x6e, 0x64, 0xa3])), 'ñandú');
});

test('vista previa: solo direcciones locales', () => {
  assert.deepEqual(extractPreviewUrls('Local: http://localhost:3000/ y http://0.0.0.0:8080. Externa https://ejemplo.com'), ['http://localhost:3000/', 'http://localhost:8080']);
});

test('git: estado y diferencias en solo lectura', { skip: false }, async (t) => {
  if (!(await detectGit())) return t.skip('Git no está instalado');
  const { db } = setup();
  const p = createProject(db, { name: 'Repo', kind: 'software', createFolder: true });
  assert.equal((await gitStatus(p)).isRepo, false);
  const g = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.invalid', ...args], { cwd: p.path!, windowsHide: true });
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(p.path!, 'a.txt'), 'uno\n');
  g('add', '.');
  g('commit', '-q', '-m', 'inicio');
  fs.writeFileSync(path.join(p.path!, 'a.txt'), 'dos\n');
  fs.writeFileSync(path.join(p.path!, 'nuevo.txt'), 'hola\n');
  const st = await gitStatus(p);
  assert.equal(st.branch, 'main');
  assert.deepEqual(st.changes.map((c) => [c.path, c.status]).sort(), [['a.txt', 'modified'], ['nuevo.txt', 'untracked']]);
  assert.match((await gitDiff(p, 'a.txt')).diff, /-uno[\s\S]*\+dos/);
  assert.match((await gitDiff(p, 'nuevo.txt')).diff, /\+hola/);
  await assert.rejects(gitDiff(p, '../fuera.txt'), ProjectError);
  db.close();
});
