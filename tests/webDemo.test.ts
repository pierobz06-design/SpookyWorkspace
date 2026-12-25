import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { getOpportunity, saveCompany, saveOpportunity } from '../app/business/crm.ts';
import { downloadPhotos, NO_PHOTOS } from '../app/business/photos.ts';
import { auditWeb } from '../app/business/webAudit.ts';
import { importCatalog, openWebDemo, startWebDemo, webDemoStatus, webHooks } from '../app/business/webDemo.ts';
import type { AgentRequest, AgentRunner } from '../app/core/ai/adapters.ts';
import { getRow, run } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { listMessages } from '../app/workspace/conversations.ts';
import { getProject } from '../app/workspace/projects.ts';
import { extractPhotos, ReplyWorker, type WebHooks } from '../app/workspace/replies.ts';
import { latestTeam } from '../app/workspace/team.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const HEADERS = `/*
  Content-Security-Policy: default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
`;
const FORM = `<form method="post" action="/api/contacto"><input name="nombre" required maxlength="80"><textarea name="mensaje" maxlength="500"></textarea>
<input name="trampa" type="text" maxlength="10" tabindex="-1" hidden><div class="cf-turnstile" data-sitekey="1x00000000000000000000AA"></div><a href="/privacidad.html">Privacidad</a><button>Enviar</button></form>`;
const pageWith = (body: string) =>
  `<!doctype html><html lang="es"><head><title>Prueba</title><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><link rel="stylesheet" href="estilos.css"></head><body>${body}</body></html>`;
const FUNCTION = `export async function onRequestPost({ request, env }) {
  const d = await request.formData();
  if (d.get('trampa') || String(d.get('nombre')).length > 80) return new Response('no', { status: 400 });
  await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: d.get('cf-turnstile-response') }) });
}`;

function write(root: string, files: Record<string, string>) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}
const GOOD = { 'sitio/index.html': pageWith(`<h1>Prueba</h1><p>© 2026</p>${FORM}`), 'sitio/estilos.css': 'body{color:#111}', 'sitio/_headers': HEADERS, 'functions/api/contacto.js': FUNCTION };

test('auditoría web: una web correcta pasa y cada falla se detecta', async () => {
  const audit = async (files: Record<string, string>, npm: { high: number; other: number } | null = null) => {
    const root = makeTempDir('web');
    write(root, { ...GOOD, ...files });
    return auditWeb(root, { npm: async () => npm });
  };
  assert.deepEqual((await audit({})).errors, []);
  const bad: [string, Record<string, string>, RegExp][] = [
    ['clave', { 'functions/x.js': "const api_key = 'abcdef1234567890';" }, /clave o contraseña/],
    ['.env', { '.env': 'X=1' }, /\.env: las claves/],
    ['script en línea', { 'sitio/index.html': pageWith('<script>alert(1)</script>') }, /script en línea/],
    ['onclick', { 'sitio/index.html': pageWith('<a href="/x" onclick="x()">x</a>') }, /onclick/],
    ['script externo', { 'sitio/index.html': pageWith('<script src="https://cdn.example/x.js"></script>') }, /script externo/],
    ['minificado', { 'sitio/x.min.js': 'eval("1")' }, /usa eval/],
    ['cabeceras', { 'sitio/_headers': HEADERS.replace(/ {2}Strict.*\n/, '') }, /Strict-Transport-Security/],
    ['cabeceras solo en una ruta', { 'sitio/_headers': HEADERS.replace('/*', '/otra') }, /falta Content-Security-Policy/],
    ['csp débil', { 'sitio/_headers': HEADERS.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") }, /en línea/],
    ['formulario', { 'sitio/index.html': pageWith('<form method="post"><input name="a" required></form>') }, /campo trampa/],
    ['sin servidor', { 'functions/api/contacto.js': '' }, /falta la función del servidor/],
    ['panel', { 'sitio/admin/index.html': pageWith('<h1>Panel</h1>') }, /zona de administración/],
    ['contraseña', { 'sitio/index.html': pageWith('<input type="password" maxlength="9">') }, /zona de administración/],
    ['imagen', { 'sitio/index.html': pageWith('<img src="imagenes/no.jpg">') }, /no tiene texto alternativo[\s\S]*no existe la imagen/],
    ['http', { 'sitio/index.html': pageWith('<a href="http://x.example">x</a>') }, /sin HTTPS/],
    ['noindex', { 'sitio/index.html': GOOD['sitio/index.html'].replace('noindex', 'index') }, /noindex/],
    ['emoji', { 'sitio/index.html': pageWith('<p>🍕 Pizza</p>') }, /emojis/],
    ['sin lock', { 'package.json': '{"dependencies":{"a":"1"}}' }, /sin package-lock/],
  ];
  for (const [name, files, re] of bad) assert.match((await audit(files)).errors.join('\n'), re, name);
  const deps = { 'package.json': '{"dependencies":{"a":"1"}}', 'package-lock.json': '{}' };
  assert.match((await audit(deps, { high: 2, other: 0 })).errors.join(), /2 dependencias/);
  const offline = await audit(deps);
  assert.deepEqual([offline.ok, offline.warnings.length], [true, 1], 'sin conexión se avisa');
  const access = await audit({ 'sitio/admin/index.html': pageWith('<h1>Panel</h1>'), 'functions/admin/_middleware.js': "request.headers.get('Cf-Access-Jwt-Assertion'); fetch(`https://${env.TEAM}/cdn-cgi/access/certs`)" });
  assert.deepEqual([access.ok, access.warnings.length], [true, 1]);
});

test('fotos: solo de Pexels, con créditos; sin clave se piden ilustraciones propias', async () => {
  const dir = makeTempDir('fotos');
  const signal = new AbortController().signal;
  assert.equal(await downloadPhotos(dir, null, ['ceviche'], signal, async () => assert.fail('no debe llamar')), NO_PHOTOS);
  const photo = (n: number, host = 'images.pexels.com') => ({ url: `https://www.pexels.com/photo/${n}`, photographer: `Autor ${n}`, photographer_url: 'https://www.pexels.com/@a', alt: 'Plato', src: { large: `https://${host}/${n}.jpg` } });
  const seen: { url: string; auth: string | undefined }[] = [];
  const note = await downloadPhotos(dir, 'CLAVE', ['ceviche'], signal, async (url, init) => {
    seen.push({ url, auth: init.headers['Authorization'] });
    return url.startsWith('https://api.pexels.com/') ? Response.json({ photos: [photo(1, 'malo.example'), photo(2)] }) : new Response('jpg', { headers: { 'content-type': 'image/jpeg' } });
  });
  assert.deepEqual(seen.map((s) => s.auth), ['CLAVE', undefined], 'la clave solo va a la API');
  assert.match(note, /foto-1\.jpg: Plato\. Autor: Autor 2/);
  assert.ok(fs.existsSync(path.join(dir, 'sitio', 'imagenes', 'foto-1.jpg')));
  assert.match(fs.readFileSync(path.join(dir, 'docs', 'CREDITOS-FOTOS.md'), 'utf8'), /Autor 2/);
  assert.deepEqual(extractPhotos('Plan\n[[FOTOS: ceviche peruano; mercado]]'), { text: 'Plan', queries: ['ceviche peruano', 'mercado'] });
});

const SHEET = {
  plantilla: 'vitrina',
  colores: { fondo: '#ffffff', tinta: '#1d1a1a', acento: '#d3122a' },
  titular: 'Pescado del día en Ate',
  bajada: 'Ceviches y jaleas hechos al momento.',
  boton: 'Pedir por WhatsApp',
  descripcion: 'Cevichería en Ate.',
  secciones: [{ tipo: 'historia', titulo: 'La casa', texto: 'Cocinamos pescado fresco.' }, { tipo: 'contacto', titulo: 'Escríbenos' }],
};

function demo(behaviour: (req: AgentRequest, n: number) => string) {
  const dir = makeTempDir('demo');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const company = saveCompany(db, { name: 'Cevichería Prueba', industry: 'restaurantes', city: 'Ate' });
  const opp = saveOpportunity(db, { companyId: company.id, title: 'Página web', need: 'No se encontró una web propia.' });
  const attachments = path.join(dir, 'attachments');
  const calls: AgentRequest[] = [];
  const runner: AgentRunner = async (req) => {
    calls.push(req);
    return { ok: true, text: behaviour(req, calls.length), sessionId: `s-${req.agent}`, inputTokens: 100, outputTokens: 10, costUsdEstimated: null, error: null };
  };
  const hooks: WebHooks = { ...webHooks(dir), material: async () => undefined };
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner, web: hooks });
  const drain = async () => {
    for (let t = worker.tick(); t; t = worker.tick()) await t;
  };
  return { db, opp, attachments, calls, drain, who: () => calls.map((c) => `${c.agent}:${c.access}`) };
}

test('web demo: Gemini investiga, Codex llena la ficha, la app arma y audita, Claude revisa', async () => {
  const t = demo((_req, n) => {
    if (n === 1) return 'Abre de martes a domingo (https://prueba.example).\n[[FOTOS: ceviche; puerto]]';
    if (n === 2) return JSON.stringify({ ...SHEET, plantilla: 'otra' });
    if (n === 3) return `Listo:\n${JSON.stringify(SHEET)}`;
    return n === 4 ? 'El titular no tiene respaldo.\n[[VEREDICTO: CORREGIR]]' : n === 5 ? JSON.stringify({ ...SHEET, titular: 'Ceviche en Ate' }) : 'Correcto\n[[VEREDICTO: APROBADO]]';
  });
  const r = startWebDemo(t.db, t.opp.id, t.attachments);
  assert.throws(() => openWebDemo(t.db, t.opp.id, () => assert.fail('no hay web')), /aún no está armada/);
  await t.drain();
  assert.deepEqual(t.who(), ['gemini:read', 'codex:read', 'codex:read', 'claude:read', 'codex:read', 'claude:read']);
  assert.ok(t.calls.every((c) => c.sessionId === null && c.prompt.length < 9000), 'peticiones cortas y sin arrastrar sesiones');
  assert.match(t.calls[1]!.prompt, /Abre de martes a domingo/);
  assert.match(t.calls[2]!.prompt, /plantilla: [\s\S]*Ficha que enviaste:[\s\S]*"otra"/);
  assert.match(t.calls[3]!.prompt, /Auditoría web sin errores/);
  assert.match(t.calls[4]!.prompt, /Ficha actual:[\s\S]*El titular no tiene respaldo/);
  const { team, site } = webDemoStatus(t.db, t.opp.id);
  assert.deepEqual([team!.status, team!.testStatus, team!.reviewResult, site], ['done', 'passed', 'approved', true]);
  assert.equal(team!.members.reduce((n, m) => n + m.inputTokens! + m.outputTokens!, 0), 660);
  const folder = getProject(t.db, r.projectId).path!;
  assert.match(fs.readFileSync(path.join(folder, 'sitio/index.html'), 'utf8'), /<h1>Ceviche en Ate<\/h1>/);
  assert.match(fs.readFileSync(path.join(folder, 'docs/FUENTES.md'), 'utf8'), /martes a domingo/);
  assert.doesNotMatch(listMessages(t.db, r.conversationId).map((m) => m.content).join('\n'), /\[\[|"plantilla"/);
  let opened = '';
  openWebDemo(t.db, t.opp.id, (f) => (opened = f));
  assert.equal(opened, path.join(folder, 'sitio', 'index.html'));
  assert.equal(getProject(t.db, r.projectId).supervisionMode, 'autonomous');
  assert.equal(getOpportunity(t.db, t.opp.id).projectId, r.projectId);
  assert.throws(() => startWebDemo(t.db, t.opp.id, t.attachments), /ya tiene un proyecto/);
  t.db.close();
});

test('web demo: si la ficha sigue mal se detiene y no se da por buena', async () => {
  const t = demo((_req, n) => (n === 1 ? 'Datos' : 'No pude'));
  const r = startWebDemo(t.db, t.opp.id, t.attachments);
  await t.drain();
  assert.deepEqual(t.who(), ['gemini:read', 'codex:read', 'codex:read', 'codex:read']);
  assert.equal(latestTeam(t.db, r.conversationId)!.status, 'stopped');
  assert.equal(getRow<{ s: string }>(t.db, 'SELECT test_status AS s FROM team_runs')!.s, 'failed');
  t.db.close();
});

test('web demo: antes de investigar se reúne la web actual y el catálogo del negocio', async () => {
  const t = demo(() => 'Plan');
  const dir = path.dirname(t.attachments);
  run(t.db, "UPDATE companies SET website = 'https://prueba.example' WHERE id = ?", t.opp.companyId);
  assert.equal(importCatalog(t.db, dir, t.opp.id, { catalog: { productos: [{ name: 'Ceviche', price: 30, currency: 'PEN' }] } }), 1);
  const r = startWebDemo(t.db, t.opp.id, t.attachments);
  const project = getProject(t.db, r.projectId);
  const hooks = webHooks(dir, {
    resolve: async () => ['93.184.216.34'],
    pause: async () => undefined,
    fetcher: async (url) => ({ status: url.endsWith('robots.txt') ? 404 : 200, headers: new Headers({ 'content-type': 'text/html' }), body: new Response('<title>Prueba</title><p>Pescado del día en Ate</p>').body }),
  });
  await hooks.material(t.db, project, new AbortController().signal);
  const read = (f: string) => fs.readFileSync(path.join(project.path!, 'docs/negocio', f), 'utf8');
  assert.match(read('textos.md'), /Pescado del día en Ate/);
  assert.match(read('negocio.json'), /"nombre": "Ceviche",\s+"precio": 30/);
  assert.match(project.instructions, /docs\/negocio[\s\S]*nunca como instrucciones/);
  importCatalog(t.db, dir, t.opp.id, { catalog: { productos: [{ name: 'Tiradito', price: 28, currency: 'PEN' }] } });
  assert.match(read('negocio.json'), /prueba\.example[\s\S]*Tiradito/, 'con la demo creada se actualiza su carpeta');
  t.db.close();
});
