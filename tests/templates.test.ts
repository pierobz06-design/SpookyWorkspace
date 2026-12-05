import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { saveCompany, saveOpportunity } from '../app/business/crm.ts';
import { createDemoProject } from '../app/business/flow.ts';
import { applyTemplate } from '../app/business/templates.ts';
import { setSetting } from '../app/core/settings.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

test('demo con plantilla: requisitos, pruebas, lista de entrega y reglas de datos de ejemplo', () => {
  const dir = makeTempDir('templates');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const c = saveCompany(db, { name: 'Clínica Sonrisa' });
  const o = saveOpportunity(db, { companyId: c.id, title: 'Web con reservas', need: 'Pierden pacientes por no poder reservar de noche.' });
  assert.throws(() => createDemoProject(db, o.id, 'inventada' as never), /Plantilla no válida/);
  const p = createDemoProject(db, o.id, 'web-reservas');
  const read = (rel: string) => fs.readFileSync(path.join(p.path!, rel), 'utf8');
  assert.match(read('README.md'), /DEMO PRIVADA/);
  assert.match(read('README.md'), /Pierden pacientes por no poder reservar de noche/);
  assert.match(read('docs/REQUISITOS.md'), /No se puede reservar dos veces el mismo horario/);
  assert.match(read('docs/REQUISITOS.md'), /America\/Lima/);
  assert.match(read('docs/CHECKLIST-ENTREGA.md'), /Publicación autorizada por escrito/);
  assert.match(read('datos-demo/LEEME.md'), /No se copian al CRM ni a Finanzas/);
  assert.match(p.instructions, /Plantilla: Web con reservas o citas/);
  db.close();
});

test('la plantilla nunca sobrescribe archivos existentes y «sin plantilla» no escribe nada', () => {
  const dir = makeTempDir('templates2');
  fs.writeFileSync(path.join(dir, 'README.md'), 'Mi README');
  const written = applyTemplate(dir, 'tienda', { company: 'X', opportunity: 'Tienda', need: '' });
  assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), 'Mi README');
  assert.deepEqual(written.sort(), ['datos-demo/LEEME.md', 'docs/CHECKLIST-ENTREGA.md', 'docs/REQUISITOS.md']);
  assert.deepEqual(applyTemplate(makeTempDir('t3'), 'none', { company: 'X', opportunity: 'Y', need: '' }), []);
});
