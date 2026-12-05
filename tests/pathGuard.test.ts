import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { addRoot, guardFromDb, listRoots, revokeRoot, rootRejectionReason } from '../app/core/security/authorizedRoots.ts';
import { recentAudit } from '../app/core/security/audit.ts';
import { isWithin, PathAccessError, PathGuard } from '../app/core/security/pathGuard.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const base = makeTempDir('guard');
const root = path.join(base, 'Proyecto');
const sibling = path.join(base, 'Proyecto2');
const outside = path.join(base, 'Fuera');
for (const d of [root, sibling, outside, path.join(root, 'src')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(outside, 'secreto.txt'), 'privado');

const guard = new PathGuard([root]);

function denied(fn: () => unknown, reason: string): void {
  assert.throws(fn, (e: unknown) => e instanceof PathAccessError && e.reason === reason);
}

test('permite rutas dentro de la carpeta autorizada, existan o no', () => {
  assert.equal(guard.resolve(path.join(root, 'src')), path.join(root, 'src'));
  assert.equal(guard.resolve('src/nuevo/archivo.ts'), path.join(root, 'src', 'nuevo', 'archivo.ts'));
  assert.equal(guard.resolve(root), root);
  assert.ok(guard.isAllowed(root.toUpperCase()), 'Windows no distingue mayúsculas');
});

test('bloquea traversal con ..', () => {
  denied(() => guard.resolve('../Fuera/secreto.txt'), 'outside_roots');
  denied(() => guard.resolve('src/../../Fuera'), 'outside_roots');
  denied(() => guard.resolve(path.join(root, '..', 'Fuera')), 'outside_roots');
});

test('bloquea rutas absolutas ajenas y el truco del prefijo', () => {
  denied(() => guard.resolve(outside), 'outside_roots');
  denied(() => guard.resolve(sibling), 'outside_roots');
  denied(() => guard.resolve('C:\\Windows\\System32'), 'outside_roots');
});

test('permite nombres que empiezan por dos puntos (no son traversal)', () => {
  assert.ok(guard.isAllowed('..config'));
  assert.ok(isWithin(root, path.join(root, '..config')));
});

test('bloquea un junction interno que apunta fuera', () => {
  const link = path.join(root, 'enlace');
  fs.symlinkSync(outside, link, 'junction');
  denied(() => guard.resolve(path.join(link, 'secreto.txt')), 'link_escape');
  denied(() => guard.resolve('enlace/nuevo.txt'), 'link_escape');
  denied(() => guard.resolve(link), 'link_escape');
});

test('acepta un junction interno que apunta dentro', () => {
  const link = path.join(root, 'atajo');
  fs.symlinkSync(path.join(root, 'src'), link, 'junction');
  assert.ok(guard.isAllowed(path.join(link, 'a.ts')));
});

test('bloquea rutas de red, de dispositivo, flujos alternativos y nombres reservados', () => {
  denied(() => guard.resolve('\\\\servidor\\compartido\\x'), 'unc_or_device');
  denied(() => guard.resolve('\\\\?\\C:\\Windows'), 'unc_or_device');
  denied(() => guard.resolve('//servidor/x'), 'unc_or_device');
  denied(() => guard.resolve('src/archivo.txt:oculto'), 'alternate_stream');
  denied(() => guard.resolve('src/CON'), 'reserved_name');
  denied(() => guard.resolve('src/nul.txt'), 'reserved_name');
  denied(() => guard.resolve('src/raro. '), 'invalid');
  denied(() => guard.resolve('src\0x'), 'invalid');
  denied(() => guard.resolve(''), 'invalid');
});

test('sin carpetas autorizadas no se permite nada', () => {
  denied(() => new PathGuard([]).resolve(root), 'no_roots');
});

test('registro de carpetas: rechaza discos completos y carpetas del sistema', () => {
  assert.match(rootRejectionReason('C:\\') ?? '', /disco completo/);
  assert.match(rootRejectionReason('C:\\Windows\\Temp') ?? '', /sistema/);
  assert.match(rootRejectionReason('C:\\Program Files\\App') ?? '', /sistema/);
  assert.match(rootRejectionReason(os.homedir()) ?? '', /subcarpeta/);
  assert.match(rootRejectionReason(path.join(os.homedir(), 'AppData', 'Roaming')) ?? '', /AppData/);
  assert.equal(rootRejectionReason(root), null);
});

test('registro de carpetas: alta, auditoría, revocación y guardián desde la base', () => {
  const { db } = makeTestDb(makeTempDir('roots'));
  denied(() => addRoot(db, 'C:\\', 'todo'), 'outside_roots');
  denied(() => addRoot(db, 'relativa', 'x'), 'invalid');
  const r = addRoot(db, root, 'Proyecto de prueba');
  addRoot(db, root.toUpperCase(), 'duplicado'); // misma carpeta: no se duplica
  assert.equal(listRoots(db).length, 1);
  assert.ok(guardFromDb(db).isAllowed(path.join(root, 'src')));
  assert.ok(recentAudit(db).some((a) => a.action === 'roots.add' && a.outcome === 'denied'));
  assert.ok(revokeRoot(db, r.id));
  assert.equal(listRoots(db).length, 0);
  denied(() => guardFromDb(db).resolve(root), 'no_roots');
  db.close();
});

test('registro de carpetas: rechaza un junction que apunta a una carpeta del sistema', () => {
  const { db } = makeTestDb(makeTempDir('roots2'));
  const link = path.join(base, 'parece-inocente');
  fs.symlinkSync(process.env['SystemRoot'] ?? 'C:\\Windows', link, 'junction');
  denied(() => addRoot(db, link, 'trampa'), 'link_escape');
  fs.rmdirSync(link);
  db.close();
});
