import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { listActivities, saveCompany } from '../app/business/crm.ts';
import { analyzeCompanyWebsite, analyzeWebsite, assertPublicUrl, isPrivateAddress, type Fetcher } from '../app/business/prospect.ts';
import { researchPrompt } from '../app/business/research.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const PUBLIC = async () => ['93.184.216.34'];
const page = (status: number, body: string, headers: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' }) => ({
  status,
  headers: new Headers(headers),
  body: new Response(body).body,
});

test('solo direcciones públicas: nunca este PC ni la red local', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:c0a8:101', '0.0.0.0']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111', '::ffff:808:808']) assert.equal(isPrivateAddress(ip), false, ip);
  await assert.rejects(assertPublicUrl('http://localhost:4317', PUBLIC), /públicas/);
  await assert.rejects(assertPublicUrl('http://intranet.empresa.pe', async () => ['10.1.2.3']), /red privada/);
  await assert.rejects(assertPublicUrl('http://[::ffff:127.0.0.1]/', PUBLIC), /red privada/);
  await assert.rejects(assertPublicUrl('ftp://empresa.pe', PUBLIC), /http o https/);
  await assert.rejects(assertPublicUrl('https://user:clave@empresa.pe', PUBLIC), /usuario ni contraseña/);
  assert.equal((await assertPublicUrl('clinica.pe', PUBLIC)).toString(), 'https://clinica.pe/');
  assert.equal((await assertPublicUrl('clinica.pe:8443', PUBLIC)).toString(), 'https://clinica.pe:8443/');
  await assert.rejects(assertPublicUrl('javascript:alert(1)', PUBLIC), /http o https/);
});

test('una redirección hacia la red local se bloquea', async () => {
  const fetcher: Fetcher = async () => page(302, '', { location: 'http://192.168.0.1/admin' });
  await assert.rejects(analyzeWebsite('https://clinica.pe', { resolve: async (h) => (h === '192.168.0.1' ? ['192.168.0.1'] : ['93.184.216.34']), fetcher }), /red privada/);
});

test('observa la página tal cual y deriva oportunidades por reglas, sin guardar correos ni teléfonos', async () => {
  const html = `<!doctype html><html><head><title>Clínica Sonrisa</title></head><body>
    <a href="tel:+5112345678">Llámanos</a><a href="mailto:info@clinica.pe">Correo</a>
    <a href="https://facebook.com/clinica">Facebook</a><img src="a.jpg"><p>© 2021 Clínica Sonrisa</p></body></html>`;
  let calls = 0;
  const fetcher: Fetcher = async (url) => (calls++ === 0 ? page(301, '', { location: 'https://www.clinica.pe/' }) : (assert.equal(url, 'https://www.clinica.pe/'), page(200, html)));
  const a = await analyzeWebsite('http://clinica.pe', { resolve: PUBLIC, fetcher, now: new Date(2026, 11, 5) });
  assert.equal(a.finalUrl, 'https://www.clinica.pe/');
  assert.equal(a.observations.title, 'Clínica Sonrisa');
  assert.equal(a.observations.mobileViewport, false);
  assert.equal(a.observations.whatsapp, false);
  assert.deepEqual(a.observations.social, ['Facebook']);
  assert.equal(a.observations.latestYear, 2021);
  assert.ok(a.opportunities.some((o) => /adaptable al móvil/.test(o)));
  assert.ok(a.opportunities.some((o) => /WhatsApp/.test(o)));
  assert.ok(a.opportunities.some((o) => /2021: podría estar desactualizada/.test(o)));
  assert.ok(!a.opportunities.some((o) => /HTTPS/.test(o)), 'terminó en https');
  assert.ok(!JSON.stringify(a).includes('info@clinica.pe') && !JSON.stringify(a).includes('2345678'), 'no guarda datos de contacto');

  await assert.rejects(analyzeWebsite('https://clinica.pe/doc.pdf', { resolve: PUBLIC, fetcher: async () => page(200, '%PDF', { 'content-type': 'application/pdf' }) }), /no es una página web/);
});

test('el análisis queda en la actividad de la empresa con fuente y fecha', async () => {
  const dir = makeTempDir('prospect');
  const { db } = makeTestDb(dir);
  const sinWeb = saveCompany(db, { name: 'Sin web' });
  await assert.rejects(analyzeCompanyWebsite(db, sinWeb.id), /Registra primero la web/);
  const c = saveCompany(db, { name: 'Clínica Sonrisa', website: 'https://clinica.pe' });
  const html = '<html><head><meta content="width=device-width, initial-scale=1" name="viewport" /><meta name="description" content="Dentistas"></head><body><a href="https://wa.me/51999">WhatsApp</a> Reserva tu cita <form></form></body></html>';
  await analyzeCompanyWebsite(db, c.id, { resolve: PUBLIC, fetcher: async () => page(200, html), now: new Date(2026, 11, 5) });
  const note = listActivities(db, { companyId: c.id }).find((x) => x.summary.startsWith('Análisis web'))!;
  assert.match(note.summary, /fuente: https:\/\/clinica\.pe\//);
  assert.match(note.summary, /adaptada al móvil · menciona reservas o citas · WhatsApp/);
  db.close();
});

test('buscar empresas: solo empresas reales con fuente y sin datos de personas', () => {
  const p = researchPrompt('prospects', 'clínicas dentales en Miraflores', '', '2026-12-05');
  for (const must of ['prospectos.md', 'Fuente (URL donde la encontraste)', 'no inventes nombres', 'No anotes datos de personas', 'no contactes a nadie', '2026-12-05']) assert.ok(p.includes(must), must);
});
