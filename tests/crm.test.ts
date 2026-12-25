import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import {
  addActivity,
  completeActivity,
  deleteCompany,
  dueFollowUps,
  exportCsv,
  getCompany,
  hasContactableContact,
  listActivities,
  listBusinesses,
  listCompanies,
  listOpportunities,
  saveBusiness,
  saveCompany,
  saveContact,
  saveOpportunity,
} from '../app/business/crm.ts';
import { getRows } from '../app/core/db/database.ts';
import { homeSummary } from '../app/core/home.ts';
import { search } from '../app/core/search.ts';
import { ProjectError } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const setup = () => makeTestDb(makeTempDir('crm')).db;
const rejects = (fn: () => unknown, status: number, re?: RegExp) => assert.throws(fn, (e: unknown) => e instanceof ProjectError && e.statusCode === status && (!re || re.test(e.message)));

test('base inicial vacía: sin negocios, empresas ni oportunidades de ejemplo (§57)', () => {
  const db = setup();
  assert.deepEqual(listBusinesses(db), []);
  assert.deepEqual(listCompanies(db), []);
  assert.deepEqual(listOpportunities(db), []);
  db.close();
});

test('negocios independientes con presupuesto en céntimos y estados', () => {
  const db = setup();
  const b = saveBusiness(db, { name: 'Agencia web', objectives: 'Primeros 3 clientes', budgetCents: 50_000 });
  assert.equal(b.currency, 'PEN');
  assert.equal(b.status, 'active');
  rejects(() => saveBusiness(db, { name: 'Agencia web' }), 409);
  assert.equal(saveBusiness(db, { id: b.id, status: 'paused' }).status, 'paused');
  db.close();
});

test('empresas: RUC peruano válido y único, web con protocolo, búsqueda', () => {
  const db = setup();
  const c = saveCompany(db, { name: 'Clínica Dental Sonrisa', ruc: '20601234567', industry: 'Salud', city: 'Arequipa', source: 'Google Maps, 04/12/2026' });
  rejects(() => saveCompany(db, { name: 'Otra', ruc: '20601234567' }), 409);
  rejects(() => saveCompany(db, { name: 'Otra', ruc: '30601234567' }), 400);
  rejects(() => saveCompany(db, { name: 'Otra', ruc: '2060' }), 400);
  rejects(() => saveCompany(db, { name: 'Otra', website: 'sonrisa.pe' }), 400);
  assert.equal(listCompanies(db, { q: 'dental' })[0]?.id, c.id);
  assert.equal(listCompanies(db, { q: 'arequipa' }).length, 1);
  assert.equal(search(db, 'sonrisa')[0]?.entityType, 'company');
  db.close();
});

test('consentimiento: no se puede pasar a "contactado" sin un contacto autorizado (§45)', () => {
  const db = setup();
  const c = saveCompany(db, { name: 'Ferretería Los Andes' });
  const o = saveOpportunity(db, { companyId: c.id, title: 'Catálogo web', stage: 'qualified' });
  rejects(() => saveOpportunity(db, { id: o.id, stage: 'contacted' }), 409, /consentimiento/);
  rejects(() => saveOpportunity(db, { companyId: c.id, title: 'Otra', stage: 'proposal' }), 409);

  rejects(() => saveContact(db, { companyId: c.id, name: 'Rosa Quispe', consentStatus: 'granted' }), 400, /cómo y cuándo/);
  const p = saveContact(db, { companyId: c.id, name: 'Rosa Quispe', email: 'rosa@ejemplo.pe', consentStatus: 'granted', consentBasis: 'Formulario de contacto de su web, 03/12/2026' });
  assert.equal(p.contactable, true);
  assert.equal(saveOpportunity(db, { id: o.id, stage: 'contacted' }).stage, 'contacted');

  // Baja: retira el consentimiento, queda registrado y bloquea nuevos contactos.
  const otra = saveCompany(db, { name: 'Otra Empresa' });
  assert.equal(saveContact(db, { id: p.id, companyId: otra.id }).companyId, otra.id);
  assert.equal(saveContact(db, { id: p.id, companyId: c.id }).companyId, c.id);
  const off = saveContact(db, { id: p.id, optOut: true });
  assert.equal(off.consentStatus, 'withdrawn');
  assert.equal(off.contactable, false);
  assert.equal(hasContactableContact(db, c.id), false);
  rejects(() => addActivity(db, { opportunityId: o.id, contactId: p.id, type: 'call', summary: 'Llamar' }), 409, /no ser contactado|consentimiento/);
  const o2 = saveOpportunity(db, { companyId: c.id, title: 'Tienda online', stage: 'qualified' });
  rejects(() => saveOpportunity(db, { id: o2.id, stage: 'interested' }), 409);
  const consentLog = listActivities(db, { companyId: c.id }).filter((a) => a.type === 'consent').map((a) => a.summary);
  assert.ok(consentLog.some((s) => /dio su consentimiento/.test(s)));
  assert.ok(consentLog.some((s) => /baja/.test(s)));
  rejects(() => saveContact(db, { companyId: c.id, name: 'X', email: 'no-es-correo' }), 400);
  db.close();
});

test('rechazo exige motivo; los cambios de estado quedan en el historial', () => {
  const db = setup();
  const c = saveCompany(db, { name: 'Panadería Central' });
  const o = saveOpportunity(db, { companyId: c.id, title: 'Web', stage: 'identified', valueCents: 120_000 });
  rejects(() => saveOpportunity(db, { id: o.id, stage: 'rejected' }), 400, /motivo/);
  saveOpportunity(db, { id: o.id, stage: 'rejected', lostReason: 'Ya tienen proveedor' });
  const changes = listActivities(db, { opportunityId: o.id }).filter((a) => a.type === 'stage_change').map((a) => a.summary);
  assert.deepEqual(changes, ['Identificado → Rechazado', 'Oportunidad creada: Identificado']);
  db.close();
});

test('seguimientos: la próxima acción con fecha aparece en Inicio y se puede completar', () => {
  const db = setup();
  const c = saveCompany(db, { name: 'Hotel Mirador' });
  const hoy = new Date();
  hoy.setHours(15, 0, 0, 0);
  const o = saveOpportunity(db, { companyId: c.id, title: 'Reservas online', nextAction: 'Enviar demo', nextActionAt: hoy.toISOString() });
  const due = dueFollowUps(db);
  assert.equal(due.length, 1);
  assert.equal(due[0]?.opportunityTitle, 'Reservas online');
  const home = homeSummary(db);
  assert.ok(home.attention.some((a) => a.type === 'follow_up' && /Hotel Mirador/.test(a.title)));
  // Cambiar la próxima acción reemplaza el seguimiento anterior (no se acumulan).
  const manana = new Date(hoy.getTime() + 86_400_000);
  saveOpportunity(db, { id: o.id, nextAction: 'Llamar para confirmar', nextActionAt: manana.toISOString() });
  assert.equal(dueFollowUps(db).length, 0);
  assert.equal(dueFollowUps(db, manana)[0]?.summary, 'Llamar para confirmar');
  completeActivity(db, dueFollowUps(db, manana)[0]!.id);
  assert.equal(dueFollowUps(db, manana).length, 0);
  saveOpportunity(db, { id: o.id, nextAction: 'Llamar otra vez', nextActionAt: manana.toISOString() });
  assert.equal(dueFollowUps(db, manana).length, 1);
  saveOpportunity(db, { id: o.id, nextAction: '', nextActionAt: null });
  assert.equal(dueFollowUps(db, manana).length, 0, 'al quitar la próxima acción se cierra su seguimiento');
  db.close();
});

test('exportación CSV (separador ; con BOM) y borrado en cascada', () => {
  const db = setup();
  const b = saveBusiness(db, { name: 'Agencia' });
  const c = saveCompany(db, { name: 'Taller "El Rápido"; SAC', businessId: b.id, city: 'Lima' });
  saveContact(db, { companyId: c.id, name: 'José Pérez', consentStatus: 'denied' });
  saveOpportunity(db, { companyId: c.id, businessId: b.id, title: 'Sistema de citas', valueCents: 250_050 });
  const companies = exportCsv(db, 'companies');
  assert.ok(companies.startsWith('﻿Empresa;RUC'));
  assert.match(companies, /"Taller ""El Rápido""; SAC"/);
  assert.match(exportCsv(db, 'opportunities'), /Sistema de citas;.*;Agencia;Identificado;2500\.50;PEN/);
  assert.match(exportCsv(db, 'contacts'), /José Pérez;.*;denied/);
  assert.equal(listBusinesses(db)[0]?.companies, 1);
  assert.equal(listBusinesses(db)[0]?.openOpportunities, 1);
  deleteCompany(db, c.id);
  assert.deepEqual(getRows(db, 'SELECT * FROM contacts'), []);
  assert.deepEqual(getRows(db, 'SELECT * FROM opportunities'), []);
  assert.throws(() => getCompany(db, c.id), ProjectError);
  db.close();
});

test('un negocio solo se elimina si está vacío', async () => {
  const { deleteBusiness } = await import('../app/business/crm.ts');
  const db = setup();
  const b = saveBusiness(db, { name: 'Para borrar' });
  const used = saveBusiness(db, { name: 'Con empresa' });
  saveCompany(db, { name: 'Empresa X', businessId: used.id });
  rejects(() => deleteBusiness(db, used.id), 409);
  deleteBusiness(db, b.id);
  assert.equal(listBusinesses(db).some((x) => x.id === b.id), false);
  db.close();
});
