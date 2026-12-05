import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { saveBusiness, saveCompany, saveContact, saveOpportunity } from '../app/business/crm.ts';
import { addWorkLog, deleteWorkLog, listWorkLogs, projectEstimates } from '../app/business/estimates.ts';
import { markPaid, receivableFromQuote, saveEntry } from '../app/business/finances.ts';
import { createDemoProject } from '../app/business/flow.ts';
import { defaultQuoteInput, saveQuote, setQuoteStatus } from '../app/business/quotes.ts';
import { setSetting } from '../app/core/settings.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

function setup() {
  const dir = makeTempDir('estimates');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const b = saveBusiness(db, { name: 'Agencia' });
  const c = saveCompany(db, { name: 'Clínica', businessId: b.id });
  saveContact(db, { companyId: c.id, name: 'Ana', consentStatus: 'granted', consentBasis: 'Formulario' });
  const o = saveOpportunity(db, { companyId: c.id, businessId: b.id, title: 'Web' });
  const p = createDemoProject(db, o.id);
  return { db, b, o, p };
}

test('sin cotización aceptada no hay estimado (no se inventa nada)', () => {
  const { db, o } = setup();
  const q = saveQuote(db, o.id, { ...defaultQuoteInput(), hourlyCostCents: 2_000 });
  assert.deepEqual(projectEstimates(db), []);
  setQuoteStatus(db, q.id, 'sent');
  assert.deepEqual(projectEstimates(db), [], 'enviada todavía no es aceptada');
  db.close();
});

test('estimado frente a real: horas, costo con tus horas, cobrado sin IGV y beneficio', () => {
  const { db, o, p, b } = setup();
  // 36 h estimadas a S/ 20/h = S/ 720 de mano de obra; con IGV.
  const q = saveQuote(db, o.id, { ...defaultQuoteInput(), hourlyCostCents: 2_000, directCosts: [{ description: 'Dominio', cents: 11_000 }], applyIgv: true });
  setQuoteStatus(db, q.id, 'sent');
  setQuoteStatus(db, q.id, 'accepted');
  const rec = receivableFromQuote(db, q.id, '2026-12-01');

  let [e] = projectEstimates(db);
  assert.equal(e!.estimated.hours, q.totals.hours);
  assert.equal(e!.estimated.costCents, q.totals.costCents);
  assert.equal(e!.real.hours, 0);
  assert.equal(e!.real.pendingCents, q.totals.totalCents);
  assert.equal(e!.settled, false);

  for (const day of ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-12-02']) addWorkLog(db, { projectId: p.id, date: day, minutes: 8 * 60, note: 'Desarrollo' });
  addWorkLog(db, { projectId: p.id, date: '2026-12-03', minutes: 30 });
  saveEntry(db, { kind: 'expense', amountCents: 11_000, description: 'Dominio', projectId: p.id, businessId: b.id, paidAt: '2026-12-02' });
  markPaid(db, rec.id, '2026-12-05');

  [e] = projectEstimates(db);
  assert.equal(e!.real.hours, 40.5);
  assert.equal(e!.real.laborCents, 81_000);
  assert.equal(e!.real.costCents, 81_000 + 11_000);
  assert.equal(e!.real.collectedCents, q.totals.totalCents);
  assert.equal(e!.real.collectedNetCents, Math.round(q.totals.totalCents / 1.18), 'el IGV no es beneficio');
  assert.equal(e!.real.profitCents, e!.real.collectedNetCents - e!.real.costCents);
  assert.equal(e!.deviation.hoursPct, Math.round(((40.5 - q.totals.hours) / q.totals.hours) * 1000) / 10);
  assert.equal(e!.settled, true);

  const logs = listWorkLogs(db, p.id);
  assert.equal(logs.length, 6);
  deleteWorkLog(db, logs[0]!.id);
  assert.equal(listWorkLogs(db, p.id).length, 5);
  db.close();
});

test('horas: sin fechas futuras ni cantidades imposibles', () => {
  const { db, p } = setup();
  assert.throws(() => addWorkLog(db, { projectId: p.id, date: '2999-01-01', minutes: 60 }), /futura/);
  assert.throws(() => addWorkLog(db, { projectId: p.id, minutes: 0 }), /entre 1 minuto/);
  assert.throws(() => addWorkLog(db, { projectId: p.id, minutes: 1441 }), /entre 1 minuto/);
  db.close();
});
