import assert from 'node:assert/strict';
import path from 'node:path';
import { after, test } from 'node:test';
import { csvCell, saveBusiness, saveCompany, saveContact, saveOpportunity } from '../app/business/crm.ts';
import { createDemoProject } from '../app/business/flow.ts';
import { deleteEntry, exportEntriesCsv, financeSummary, listEntries, markPaid, materializeRecurring, receivableFromQuote, saveEntry, saveRecurring } from '../app/business/finances.ts';
import { defaultQuoteInput, saveQuote, setQuoteStatus } from '../app/business/quotes.ts';
import { getRow, run } from '../app/core/db/database.ts';
import { homeSummary } from '../app/core/home.ts';
import { setSetting } from '../app/core/settings.ts';
import { ProjectError } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const setup = () => {
  const dir = makeTempDir('fin');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  return { db, dir };
};

test('base vacía: resumen en cero, sin movimientos de ejemplo (§57)', () => {
  const { db } = setup();
  const s = financeSummary(db, '2026-12', '2026-12-05');
  assert.deepEqual(s.income, {});
  assert.deepEqual(s.receivable, {});
  assert.deepEqual(listEntries(db), []);
  db.close();
});

test('ingresos y gastos reales del mes; lo pendiente no cuenta como cobrado (§49)', () => {
  const { db } = setup();
  saveEntry(db, { kind: 'income', amountCents: 150_000, description: 'Web clínica', paidAt: '2026-12-02' });
  saveEntry(db, { kind: 'expense', amountCents: 9_000, description: 'Hosting', paidAt: '2026-12-03', category: 'Servicios' });
  const pending = saveEntry(db, { kind: 'income', status: 'pending', amountCents: 80_000, description: 'Segunda cuota', dueDate: '2026-12-20' });
  saveEntry(db, { kind: 'income', amountCents: 5_000, currency: 'usd', description: 'Consultoría', paidAt: '2026-12-04' });
  saveEntry(db, { kind: 'income', amountCents: 99_999, description: 'Mes anterior', paidAt: '2026-11-30' });
  let s = financeSummary(db, '2026-12', '2026-12-05');
  assert.deepEqual(s.income, { PEN: 150_000, USD: 5_000 }, 'monedas separadas, sin tipos de cambio inventados');
  assert.equal(s.net['PEN'], 141_000);
  assert.equal(s.receivable['PEN'], 80_000);
  assert.equal(s.upcoming[0]?.id, pending.id);
  markPaid(db, pending.id, '2026-12-06');
  s = financeSummary(db, '2026-12', '2026-12-06');
  assert.equal(s.income['PEN'], 230_000);
  assert.equal(s.receivable['PEN'], undefined);
  assert.throws(() => markPaid(db, pending.id), ProjectError);
  db.close();
});

test('validación: importes positivos y fechas válidas', () => {
  const { db } = setup();
  assert.throws(() => saveEntry(db, { kind: 'income', amountCents: 0, description: 'x' }), ProjectError);
  assert.throws(() => saveEntry(db, { kind: 'expense', amountCents: 100, description: ' ' }), ProjectError);
  assert.throws(() => saveEntry(db, { kind: 'expense', amountCents: 100, description: 'x', dueDate: '5/12/2026' }), ProjectError);
  db.close();
});

test('recurrentes: se generan como pendientes una sola vez por fecha, también fin de mes', () => {
  const { db } = setup();
  const r = saveRecurring(db, { kind: 'expense', amountCents: 7_000, currency: 'PEN', description: 'Suscripción IA', category: 'IA', businessId: null, every: 'monthly', nextDate: '2026-10-31' });
  assert.equal(materializeRecurring(db, '2026-12-05'), 2); // 31/10 y 30/11
  assert.equal(materializeRecurring(db, '2026-12-05'), 0, 'idempotente');
  const due = listEntries(db).map((e) => e.dueDate).sort();
  assert.deepEqual(due, ['2026-10-31', '2026-11-30']);
  assert.equal(getRow<{ next_date: string }>(db, 'SELECT next_date FROM fin_recurring WHERE id = ?', r.id)?.next_date, '2026-12-31');
  db.close();
});

test('cotización aceptada → cobro pendiente vinculado al proyecto; rentabilidad por proyecto y presupuesto del negocio', () => {
  const { db } = setup();
  const b = saveBusiness(db, { name: 'Agencia', budgetCents: 20_000 });
  const c = saveCompany(db, { name: 'Clínica', businessId: b.id });
  saveContact(db, { companyId: c.id, name: 'Ana', consentStatus: 'granted', consentBasis: 'Formulario' });
  const o = saveOpportunity(db, { companyId: c.id, businessId: b.id, title: 'Web' });
  const p = createDemoProject(db, o.id);
  const q = saveQuote(db, o.id, { ...defaultQuoteInput(), hourlyCostCents: 2_000, applyIgv: true });
  assert.throws(() => receivableFromQuote(db, q.id), /aceptada/);
  setQuoteStatus(db, q.id, 'sent');
  setQuoteStatus(db, q.id, 'accepted');
  const rec = receivableFromQuote(db, q.id, '2026-12-01');
  assert.equal(rec.status, 'pending');
  assert.equal(rec.amountCents, q.totals.totalCents);
  assert.equal(rec.projectId, p.id);
  assert.throws(() => receivableFromQuote(db, q.id), /ya tiene/);
  saveEntry(db, { id: rec.id, description: 'Cobro con otro nombre' });
  assert.throws(() => receivableFromQuote(db, q.id), /ya tiene/, 'aunque se cambie la descripción');
  // Vencido → aparece en Inicio.
  assert.ok(homeSummary(db, new Date(2026, 11, 5)).attention.some((a) => a.type === 'finance_overdue' && a.title.includes('Cobro vencido')));
  markPaid(db, rec.id, '2026-12-05');
  saveEntry(db, { kind: 'expense', amountCents: 30_000, description: 'Plantilla', projectId: p.id, businessId: b.id, paidAt: '2026-12-05' });
  const s = financeSummary(db, '2026-12', '2026-12-05');
  const proj = s.projects.find((x) => x.projectId === p.id)!;
  assert.equal(proj.profit, q.totals.totalCents - 30_000);
  assert.deepEqual(s.budgets[0], { businessId: b.id, name: 'Agencia', budgetCents: 20_000, spentCents: 30_000 });
  db.close();
});

test('exportación CSV para Excel y borrado auditado', () => {
  const { db } = setup();
  const e = saveEntry(db, { kind: 'expense', amountCents: 12_345, description: '=HYPERLINK("x")', paidAt: '2026-12-01' });
  const csv = exportEntriesCsv(db);
  assert.ok(csv.startsWith('﻿Tipo;Estado;Importe'));
  assert.ok(csv.includes('123,45'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), 'neutraliza fórmulas (inyección CSV)');
  deleteEntry(db, e.id);
  assert.ok(getRow(db, "SELECT 1 FROM audit_log WHERE action = 'finance.delete'"));
  db.close();
});

test('el gasto de IA del mes se cuenta con la hora local y el CSV no deja fórmulas', () => {
  const { db } = setup();
  const add = (id: string, at: Date) => run(db, "INSERT INTO agent_runs (id, agent, access, status, started_at) VALUES (?, 'claude', 'read', 'succeeded', ?)", id, at.toISOString());
  add('a', new Date(2026, 10, 30, 23, 30));
  add('b', new Date(2026, 11, 1, 0, 30));
  assert.equal(financeSummary(db, '2026-11', '2026-12-05').ai.runs, 1);
  assert.equal(financeSummary(db, '2026-12', '2026-12-05').ai.runs, 1);
  assert.equal(csvCell('=1+1'), `"'=1+1"`);
  assert.equal(csvCell('\t=1+1'), `"'\t=1+1"`);
  assert.equal(csvCell('+51 987 654 321'), '+51 987 654 321');
  assert.equal(csvCell('a;"b"'), '"a;""b"""');
  db.close();
});
