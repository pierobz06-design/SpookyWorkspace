import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { run } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { listEvents } from '../app/workspace/events.ts';
import { createProject } from '../app/workspace/projects.ts';
import { fileHistory, readVersion, restoreVersion, undoRestore } from '../app/workspace/versions.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const dir = makeTempDir('versions');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Tesis', kind: 'academic', createFolder: true });
  const root = project.path!;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'borrador.md'), 'Versión uno\n');
  git('add', '.');
  git('commit', '-q', '-m', 'Primer borrador');
  fs.writeFileSync(path.join(root, 'borrador.md'), 'Versión dos\n');
  git('commit', '-q', '-am', 'Correcciones del profesor');
  git('mv', 'borrador.md', 'capitulo1.md');
  git('commit', '-q', '-m', 'Renombrar a capítulo 1');
  return { db, project, root, versionsDir: path.join(dir, 'versiones') };
}

test('historial de un archivo con sus renombres y vista de una versión anterior', async () => {
  const { db, project } = setup();
  const versions = await fileHistory(project, 'capitulo1.md');
  assert.deepEqual(
    versions.map((v) => [v.subject, v.path]),
    [
      ['Renombrar a capítulo 1', 'capitulo1.md'],
      ['Correcciones del profesor', 'borrador.md'],
      ['Primer borrador', 'borrador.md'],
    ],
  );
  const first = await readVersion(project, 'capitulo1.md', versions[2]!.sha);
  assert.equal(first.content, 'Versión uno\n');
  assert.equal(first.binary, false);
  await assert.rejects(readVersion(project, 'capitulo1.md', 'abcdef1'), /no existe en el historial/);
  await assert.rejects(fileHistory(project, '../fuera.txt'), /fuera|permit|no está/i);
  db.close();
});

test('restaurar guarda lo actual y se puede deshacer; no se permite si una IA está escribiendo', async () => {
  const { db, project, root, versionsDir } = setup();
  const file = path.join(root, 'capitulo1.md');
  fs.writeFileSync(file, 'Mi trabajo de hoy sin confirmar\n');
  const versions = await fileHistory(project, 'capitulo1.md');
  const r = await restoreVersion(db, project, 'capitulo1.md', versions[2]!.sha.slice(0, 7), versionsDir);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Versión uno\n');
  assert.ok(r.undoId);
  assert.ok(listEvents(db, project.id).some((e) => e.type === 'file.restored'));
  undoRestore(db, project, r.undoId!, versionsDir);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Mi trabajo de hoy sin confirmar\n', 'deshacer recupera exactamente lo que había');
  assert.throws(() => undoRestore(db, project, r.undoId!, versionsDir), /ya no existe/);

  run(db, "INSERT INTO agent_runs (id, task_id, project_id, agent, access, status, started_at) VALUES (?, 't', ?, 'claude', 'write', 'running', ?)", randomUUID(), project.id, new Date().toISOString());
  await assert.rejects(restoreVersion(db, project, 'capitulo1.md', versions[1]!.sha, versionsDir), /Una IA está modificando/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Mi trabajo de hoy sin confirmar\n');
  db.close();
});
