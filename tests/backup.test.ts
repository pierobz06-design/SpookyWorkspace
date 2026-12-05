import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { BackupError, createBackup, listBackups, pruneBackups, restoreBackup, verifyBackup } from '../app/core/db/backup.ts';
import { openDatabase } from '../app/core/db/database.ts';
import { getSetting, setSetting } from '../app/core/settings.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

test('copia → cambios → restauración recupera los datos y guarda el estado previo', () => {
  const dir = makeTempDir('bk');
  const backups = path.join(dir, 'backups');
  const { db, file } = makeTestDb(dir);
  setSetting(db, 'appearance.theme', 'dark');
  const copy = createBackup(db, backups, { label: 'Antes de cambios' });
  assert.match(copy.name, /-antes-de-cambios\.db$/);
  assert.ok(verifyBackup(copy.file));

  setSetting(db, 'appearance.theme', 'light');
  db.close();

  const { safetyBackup } = restoreBackup({ dbPath: file, backupFile: copy.file, backupsDir: backups });
  assert.ok(safetyBackup && fs.existsSync(safetyBackup.file));

  const reopened = openDatabase(file);
  assert.equal(getSetting(reopened, 'appearance.theme'), 'dark');
  reopened.close();

  const safety = openDatabase(safetyBackup.file, { readOnly: true });
  assert.equal(getSetting(safety, 'appearance.theme'), 'light', 'el estado previo no se pierde');
  safety.close();
});

test('rechaza restaurar archivos dañados o ajenos', () => {
  const dir = makeTempDir('bk2');
  const { db, file } = makeTestDb(dir);
  db.close();
  const fake = path.join(dir, 'falsa.db');
  fs.writeFileSync(fake, 'esto no es una base de datos');
  assert.equal(verifyBackup(fake), false);
  assert.throws(() => restoreBackup({ dbPath: file, backupFile: fake, backupsDir: dir }), BackupError);

  const foreign = openDatabase(path.join(dir, 'ajena.db'));
  foreign.exec('CREATE TABLE x (y)');
  foreign.close();
  assert.equal(verifyBackup(path.join(dir, 'ajena.db')), false);
  assert.equal(verifyBackup(path.join(dir, 'no-existe.db')), false);
});

test('la retención borra solo las copias propias más antiguas', () => {
  const dir = makeTempDir('bk3');
  const backups = path.join(dir, 'backups');
  const { db } = makeTestDb(dir);
  for (let i = 0; i < 4; i++) createBackup(db, backups, { now: new Date(2026, 0, 1, 10, 0, i) });
  fs.writeFileSync(path.join(backups, 'nota-personal.txt'), 'no tocar');
  createBackup(db, backups, { now: new Date(2026, 0, 1, 10, 0, 9), retention: 2 });
  const names = listBackups(backups).map((b) => b.name);
  assert.equal(names.length, 2);
  assert.ok(names[0]!.includes('100009'));
  assert.ok(fs.existsSync(path.join(backups, 'nota-personal.txt')));
  assert.throws(() => pruneBackups(backups, 0), BackupError);
  db.close();
});
