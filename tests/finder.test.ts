import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { finderPrompt, parseFound, ProspectFinder, suggestFrom, websiteGaps } from '../app/business/finder.ts';
import { MONTHLY_CAP, searchPlaces } from '../app/business/places.ts';
import type { WebAnalysis } from '../app/business/prospect.ts';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { getRow, getRows } from '../app/core/db/database.ts';
import { getKey, keyStatus, setKey } from '../app/core/keys.ts';
import { recentAudit } from '../app/core/security/audit.ts';
import { getSetting, setSetting } from '../app/core/settings.ts';
import { buildApp, TOKEN_HEADER } from '../app/server/app.ts';
import { listCompanies } from '../app/business/crm.ts';
import { cleanupTemp, makeTempDir, makeTestDb, testConfig } from './helpers.ts';

after(cleanupTemp);

const KEY = 'clave-de-prueba-de-places-123456';
const visit = (x: { https?: boolean; mobile?: boolean; loadMs?: number; status?: number } = {}): WebAnalysis =>
  ({ status: x.status ?? 200, loadMs: x.loadMs ?? 500, observations: { https: x.https ?? true, mobileViewport: x.mobile ?? true } }) as WebAnalysis;
const PLACES = {
  places: [
    { id: 'P1', displayName: { text: 'Cevichería Prueba Uno' }, formattedAddress: 'Av. Prueba 1, Ate', rating: 3.1, userRatingCount: 80, googleMapsUri: 'https://maps.google.com/?cid=1' },
    { id: 'P2', displayName: { text: 'Pollería Prueba Dos' }, formattedAddress: 'Av. Prueba 2, Ate', rating: 4.6, userRatingCount: 200, websiteUri: 'http://dos.example/', googleMapsUri: 'https://maps.google.com/?cid=2' },
    { id: 'P3', displayName: { text: 'Cerrado' }, businessStatus: 'CLOSED_PERMANENTLY' },
  ],
};
const FOUND = JSON.stringify([
  { nombre: 'Chifa Prueba Tres', distrito: 'Ate', web: '', redes: 'https://www.facebook.com/chifa3', fuente: 'https://directorio.example/chifa', quejas: ['demora en la atención', 'llamar al 999888777'] },
  { nombre: 'cevicheria prueba uno', distrito: 'Ate', web: 'https://uno.example', redes: '', fuente: 'https://directorio.example/uno', quejas: [] },
  { nombre: 'Sin fuente', distrito: 'Ate', web: '', redes: '', fuente: '', quejas: [] },
  { nombre: 'Desde Maps', distrito: 'Ate', web: '', redes: '', fuente: 'https://www.google.com/maps/place/x', quejas: [] },
]);

function setup(options: { key?: boolean; text?: string; runner?: AgentRunner | null } = {}) {
  const dir = makeTempDir('finder');
  const { db } = makeTestDb(dir);
  if (options.key !== false) setKey(dir, 'googlePlaces', KEY);
  const requests: { url: string; init: { headers: Record<string, string>; body?: string } }[] = [];
  const prompts: string[] = [];
  const runner: AgentRunner = async (req) => {
    prompts.push(req.prompt);
    assert.deepEqual([req.agent, req.access], ['gemini', 'read']);
    return { ok: true, text: options.text ?? `Aquí está:\n${FOUND}`, sessionId: null, inputTokens: 5, outputTokens: 5, costUsdEstimated: null, error: null };
  };
  const make = () =>
    new ProspectFinder(db, {
      dataDir: dir,
      workDir: path.join(dir, 'w'),
      runner: options.runner === undefined ? runner : options.runner,
      fetcher: async (url, init) => {
        requests.push({ url, init });
        return Response.json(PLACES);
      },
      analyze: async (url) => (url.includes('dos.') ? visit({ https: false, loadMs: 4200 }) : visit()),
    });
  return { dir, db, requests, prompts, make, finder: make() };
}

test('carencias y sugerencias salen de reglas fijas', () => {
  const codes = (g: { code: string }[]) => g.map((x) => x.code);
  assert.deepEqual(codes(websiteGaps({ website: '', social: '' }, null)), ['sin_web']);
  assert.deepEqual(codes(websiteGaps({ website: '', social: 'https://facebook.com/x' }, null)), ['solo_redes']);
  const w = { website: 'https://a.example', social: '' };
  assert.deepEqual(codes(websiteGaps(w, visit({ https: false, loadMs: 5000, mobile: false }))), ['insegura', 'lenta', 'movil']);
  assert.deepEqual(codes(websiteGaps(w, visit({ status: 403 }))), [], 'un bloqueo a la visita no es una falla del negocio');
  assert.deepEqual(codes(websiteGaps(w, visit({ status: 500 }))), ['caida']);
  assert.deepEqual(codes(websiteGaps(w, new Error('El certificado de seguridad de la página no es válido'))), ['insegura']);
  assert.deepEqual(suggestFrom([{ code: 'sin_web', text: '' }], ['Demora en la atención', 'sin stock']).map((s) => s.type), ['web', 'sistema', 'datos']);
  assert.deepEqual(suggestFrom([], []), [], 'sin carencias no se sugiere nada');
});

test('la lista de la investigación descarta lo que no tiene fuente, Google Maps y datos personales', () => {
  const list = parseFound(FOUND)!;
  assert.deepEqual(list.map((b) => b.name), ['Chifa Prueba Tres', 'cevicheria prueba uno']);
  assert.deepEqual(list[0]!.complaints, ['demora en la atención']);
  assert.equal(parseFound('No encontré nada'), null);
  assert.deepEqual(parseFound('[]'), []);
  assert.match(finderPrompt('restaurantes', 'Ate'), /No uses Google Maps como fuente/);
});

test('búsqueda completa: combina fuentes y no guarda datos de Google', async () => {
  const t = setup();
  t.finder.start({ industry: 'restaurantes', zone: 'Ate' });
  assert.throws(() => t.finder.start({ industry: 'x1', zone: 'x2' }), /Ya hay una búsqueda/);
  await t.finder.idle();
  assert.equal(t.requests[0]!.init.headers['X-Goog-Api-Key'], KEY);
  assert.doesNotMatch(t.requests[0]!.url, /clave/);
  assert.match(t.requests[0]!.init.body!, /restaurantes en Ate/);
  assert.doesNotMatch(t.prompts[0]!, /Pollería Prueba Dos/, 'lo de Google no se pasa a la IA');
  const s = t.finder.list()[0]!;
  assert.equal(s.status, 'done');
  const by = Object.fromEntries(s.prospects.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(by).sort(), ['Chifa Prueba Tres', 'Pollería Prueba Dos', 'cevicheria prueba uno']);
  assert.deepEqual(by['Pollería Prueba Dos']!.gaps.map((g) => g.code), ['insegura', 'lenta']);
  assert.deepEqual([by['cevicheria prueba uno']!.rating, by['cevicheria prueba uno']!.gaps[0]!.code], [3.1, 'resenas']);
  assert.deepEqual(by['Chifa Prueba Tres']!.suggestions.map((x) => x.type), ['web', 'sistema']);
  const stored = JSON.stringify(getRows(t.db, 'SELECT * FROM prospects'));
  assert.doesNotMatch(stored, /Pollería|Av\. Prueba|dos\.example|3\.1/);
  assert.match(stored, /"place_id":"P2"/);
  assert.equal(getRow<{ n: number }>(t.db, "SELECT count(*) AS n FROM agent_runs WHERE agent = 'gemini' AND status = 'succeeded'")!.n, 1);
  // Tras reiniciar queda lo hallado en la web; lo de Google hay que volver a buscarlo.
  assert.deepEqual(t.make().list()[0]!.prospects.map((p) => p.name).sort(), ['Chifa Prueba Tres', 'cevicheria prueba uno']);
  t.db.close();
});

test('aprobar registra empresa y oportunidad; lo descartado no vuelve', async () => {
  const t = setup();
  t.finder.start({ industry: 'restaurantes', zone: 'Ate' });
  await t.finder.idle();
  const find = (n: string) => t.finder.list()[0]!.prospects.find((p) => p.name === n)!;
  const chifa = find('Chifa Prueba Tres');
  const opp = t.finder.approve(chifa.id, { name: chifa.name, district: 'Ate', website: '' });
  assert.equal(opp.title, 'Página web');
  assert.match(opp.need, /Sugerencia por confirmar/);
  const c = listCompanies(t.db)[0]!;
  assert.deepEqual([c.name, c.industry, c.city, c.contacts.length], ['Chifa Prueba Tres', 'restaurantes', 'Ate', 0]);
  assert.match(c.source, /directorio\.example/);
  assert.throws(() => t.finder.approve(chifa.id, { name: 'x', district: '', website: '' }), /Ya decidiste/);
  const dos = find('Pollería Prueba Dos');
  assert.throws(() => t.finder.approve(dos.id, { name: 'CHIFA prueba tres', district: 'ate', website: '' }), /Ya tienes una empresa/);
  t.finder.discard(dos.id);
  t.finder.start({ industry: 'restaurantes', zone: 'Ate' });
  await t.finder.idle();
  assert.deepEqual(t.finder.list()[0]!.prospects.map((p) => p.name), ['cevicheria prueba uno']);
  t.db.close();
});

test('sin clave o sin Gemini se dice; la parada de emergencia y el cierre detienen la búsqueda', async () => {
  const noKey = setup({ key: false });
  noKey.finder.start({ industry: 'talleres', zone: 'Ate' });
  await noKey.finder.idle();
  assert.match(noKey.finder.list()[0]!.note, /falta la clave de Google Places/);
  assert.equal(noKey.requests.length, 0);
  setSetting(noKey.db, 'agents.disabled', ['gemini']);
  assert.throws(() => noKey.finder.start({ industry: 'talleres', zone: 'Ate' }), /No hay con qué buscar/);
  setSetting(noKey.db, 'agents.disabled', []);
  setSetting(noKey.db, 'system.emergencyStop', true);
  assert.throws(() => noKey.finder.start({ industry: 'talleres', zone: 'Ate' }), /parada de emergencia/);
  noKey.db.close();

  const hang: AgentRunner = (_r, _c, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ok: false, text: '', sessionId: null, inputTokens: null, outputTokens: null, costUsdEstimated: null, error: { kind: 'cancelled', message: 'Detenida' } })));
  const t = setup({ key: false, runner: hang });
  t.finder.start({ industry: 'talleres', zone: 'Ate' });
  await t.finder.stop();
  assert.deepEqual([t.finder.list()[0]!.status, t.finder.list()[0]!.note], ['failed', 'Búsqueda detenida.']);
  assert.equal(getRow<{ status: string }>(t.db, 'SELECT status FROM agent_runs')!.status, 'cancelled');
  t.db.close();
});

test('Google Places: tope mensual y errores sin mostrar la clave', async () => {
  const { db } = makeTestDb(makeTempDir('places'));
  const signal = new AbortController().signal;
  const now = new Date('2026-12-10T12:00:00Z');
  await assert.rejects(searchPlaces(db, KEY, 'x', signal, async () => new Response('{}', { status: 403 }), now), (e: Error) => /rechazó/.test(e.message) && !e.message.includes(KEY));
  setSetting(db, 'places.usage', { month: '2026-12', count: MONTHLY_CAP });
  let called = false;
  await assert.rejects(searchPlaces(db, KEY, 'x', signal, async () => ((called = true), Response.json({})), now), /tope/);
  assert.equal(called, false);
  await searchPlaces(db, KEY, 'x', signal, async () => Response.json({}), new Date('2027-01-02T12:00:00Z'));
  assert.deepEqual(getSetting(db, 'places.usage'), { month: '2027-01', count: 1 });
  db.close();
});

test('claves: se guardan fuera de la base y la API nunca las devuelve', async () => {
  const dir = makeTempDir('keys');
  const { db } = makeTestDb(dir);
  const config = testConfig(dir);
  const token = 'token-de-prueba-suficientemente-largo';
  const app = buildApp({ config, db, token });
  const headers = { host: '127.0.0.1', [TOKEN_HEADER]: token };
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/service-keys', headers, payload });
  const saved = await put({ name: 'googlePlaces', value: KEY });
  assert.deepEqual(saved.json(), { googlePlaces: true, pexels: false });
  assert.equal(getKey(config.dataDir, 'googlePlaces'), KEY);
  const all = [saved.body, (await app.inject({ method: 'GET', url: '/api/service-keys', headers })).body, JSON.stringify(recentAudit(db)), JSON.stringify(getRows(db, 'SELECT * FROM settings'))].join();
  assert.equal(all.includes(KEY), false);
  assert.equal((await put({ name: 'googlePlaces', value: 'con espacios y corta' })).statusCode, 400);
  assert.equal((await put({ name: 'otra', value: KEY })).statusCode, 400);
  await put({ name: 'googlePlaces', value: null });
  assert.deepEqual(keyStatus(config.dataDir), { googlePlaces: false, pexels: false });
  assert.equal(fs.readFileSync(path.join(config.dataDir, 'claves.json'), 'utf8').includes(KEY), false);
  await app.close();
  db.close();
});
