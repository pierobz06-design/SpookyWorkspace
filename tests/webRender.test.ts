import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { emptyBusiness, SITE_DIR, writeBusiness } from '../app/business/businessFolder.ts';
import { auditWeb } from '../app/business/webAudit.ts';
import { contrast, designPrompt, palette, parseDesign, TEMPLATES, type Design } from '../app/business/webDesign.ts';
import { renderSite } from '../app/business/webRender.ts';
import { cleanupTemp, makeTempDir } from './helpers.ts';

after(cleanupTemp);

const sheet = (extra: object = {}) => ({
  plantilla: 'vitrina',
  colores: { fondo: '#ffffff', tinta: '#1d1a1a', acento: '#d3122a' },
  titular: 'Flores para hoy',
  bajada: 'Ramos armados el mismo día.',
  boton: 'Pedir',
  descripcion: 'Florería.',
  fotos: [1],
  secciones: [
    { tipo: 'productos', titulo: 'Ramos', numeros: [1, 2] },
    { tipo: 'servicios', titulo: 'También hacemos', items: [{ nombre: 'Bodas' }] },
    { tipo: 'contacto', titulo: 'Escríbenos', formulario: true },
  ],
  ...extra,
});
const design = (extra?: object): Design => {
  const r = parseDesign(JSON.stringify(sheet(extra)), 2);
  assert.ok('design' in r, JSON.stringify(r));
  return r.design;
};
function folder(): string {
  const dir = makeTempDir('plantilla');
  const b = emptyBusiness();
  b.contacto.whatsapp = ['987654321'];
  b.horarios = ['Lunes a sábado, 9 a 18 h'];
  const product = { descripcion: '', categoria: 'Ramos', moneda: 'PEN' as const, imagenes: [] };
  b.productos = [
    { ...product, nombre: '<img src=x onerror=alert(1)>', precio: 90, precioOferta: 75.5 },
    { ...product, nombre: 'Ramo "azul"', precio: null, precioOferta: null },
  ] as typeof b.productos;
  writeBusiness(path.join(dir, SITE_DIR), b);
  return dir;
}

test('las cuatro plantillas pasan la auditoría y pintan los datos del negocio', async () => {
  for (const plantilla of Object.keys(TEMPLATES)) {
    const dir = folder();
    renderSite(dir, 'Prueba & Hijos', design({ plantilla }));
    const audit = await auditWeb(dir);
    assert.deepEqual([audit.errors, audit.warnings], [[], []], plantilla);
    const html = fs.readFileSync(path.join(dir, 'sitio/index.html'), 'utf8');
    assert.match(html, /Lunes a sábado, 9 a 18 h/);
    assert.match(html, /<s>S\/ 90<\/s> S\/ 75[.,]50/);
    assert.match(html, /Precio por confirmar/);
    assert.match(html, /wa\.me\/51987654321/);
    assert.match(html, /Prueba &amp; Hijos/);
    assert.doesNotMatch(html, /<img src=x/, 'los datos del negocio nunca se vuelven HTML');
  }
});

test('la vitrina arma portada, ocasiones y condolencias, y no enseña un horario que falta', async () => {
  const dir = makeTempDir('vitrina');
  const b = emptyBusiness();
  b.contacto.whatsapp = ['987654321'];
  const product = (nombre: string, categoria: string, foto = true) => ({ nombre, categoria, descripcion: 'Con dedicatoria impresa.', moneda: 'PEN' as const, precio: 90, precioOferta: null, imagenes: foto ? [`imagenes/${nombre}.webp`] : [] });
  b.productos = [product('girasoles', 'Cumpleaños'), product('tulipanes', 'Arreglos'), product('manto', 'Condolencias'), product('corona', 'Condolencias', false)] as typeof b.productos;
  const images = ['girasoles', 'tulipanes', 'manto'].map((n) => ({ archivo: `imagenes/${n}.webp`, tipo: 'producto' as const, descripcion: n, producto: n }));
  writeBusiness(path.join(dir, SITE_DIR), b, { images });
  fs.mkdirSync(path.join(dir, SITE_DIR, 'imagenes'), { recursive: true });
  for (const i of images) fs.writeFileSync(path.join(dir, SITE_DIR, i.archivo), 'x');
  const r = parseDesign(JSON.stringify(sheet({ fotos: [3, 1], franja: ['Delivery en Lima'], secciones: [{ tipo: 'productos', titulo: 'Para regalar', numeros: [1, 2] }, { tipo: 'productos', titulo: 'Para acompañar', numeros: [3, 4] }, { tipo: 'pasos', titulo: 'Cómo pedir', items: [{ nombre: 'Elige', texto: 'Mira.' }, { nombre: 'Pide', texto: 'Escribe.' }] }, { tipo: 'contacto', titulo: 'Escríbenos' }] })), 4);
  assert.ok('design' in r, JSON.stringify(r));
  renderSite(dir, 'Prueba', r.design);
  const audit = await auditWeb(dir);
  assert.deepEqual([audit.errors, audit.warnings], [[], []]);
  const html = fs.readFileSync(path.join(dir, 'sitio/index.html'), 'utf8');
  const cover = /data-escena>[\s\S]*?<\/section>/.exec(html)![0];
  assert.match(cover, /girasoles/);
  assert.doesNotMatch(cover, /manto/, 'las condolencias no van en la portada');
  assert.equal((html.match(/data-carrusel/g) ?? []).length, 1, 'las condolencias no van en carrusel');
  assert.match(html, /class="productos sobria"/);
  assert.match(html, /data-entrega="dedicatoria"/);
  assert.doesNotMatch(html, /Horario/);
  assert.ok(fs.existsSync(path.join(dir, 'sitio/letras/aboreto-400.woff2')));
  const listed = { tipo: 'servicios' as const, titulo: 'Condolencias', items: [{ nombre: 'Manto' }, { nombre: 'Corona' }] };
  renderSite(dir, 'Prueba', { ...r.design, secciones: r.design.secciones.map((s) => (s.titulo === 'Para acompañar' ? listed : s)) });
  assert.match(fs.readFileSync(path.join(dir, 'sitio/index.html'), 'utf8'), /class="productos sobria"[\s\S]*manto\.webp/, 'los productos nombrados como servicios salen con foto');
  renderSite(dir, 'Prueba', { ...r.design, plantilla: 'revista' });
  for (const f of ['sitio/tienda.js', 'sitio/letras']) assert.equal(fs.existsSync(path.join(dir, f)), false, f);
});

test('el botón principal no promete algo distinto de lo que hace', () => {
  const dir = folder();
  const button = (boton: string) => {
    renderSite(dir, 'Prueba', design({ boton }));
    return /class="(?:boton|enlace)" href="https:\/\/wa\.me[^>]*>([^<]+)</.exec(fs.readFileSync(path.join(dir, 'sitio/index.html'), 'utf8'))?.[1];
  };
  assert.equal(button('Ver catálogo'), 'Escribir por WhatsApp');
  assert.equal(button('Pide tu ramo'), 'Pide tu ramo');
});

test('sin formulario no quedan ni la función ni la página de privacidad', () => {
  const dir = folder();
  renderSite(dir, 'Prueba', design());
  assert.ok(fs.existsSync(path.join(dir, 'functions/api/contacto.js')));
  renderSite(dir, 'Prueba', design({ secciones: [{ tipo: 'historia', titulo: 'Casa', texto: 'Texto.' }, { tipo: 'contacto', titulo: 'Escríbenos' }] }));
  for (const f of ['functions/api/contacto.js', 'sitio/privacidad.html']) assert.equal(fs.existsSync(path.join(dir, f)), false, f);
});

test('la ficha se valida y se limpia', () => {
  const bad = (extra: object) => {
    const r = parseDesign(JSON.stringify(sheet(extra)), 2);
    return 'problems' in r ? r.problems.join(' ') : '';
  };
  assert.match(bad({ colores: { fondo: 'red;}', tinta: '#000000', acento: '#111111' } }), /colores\.fondo/);
  assert.match(bad({ fotos: [9] }), /no existen: 9/);
  assert.match(bad({ secciones: [{ tipo: 'historia', titulo: 'A', texto: 'B' }, { tipo: 'historia', titulo: 'A', texto: 'B' }] }), /una sola sección de contacto/);
  assert.ok('problems' in parseDesign('sin ficha', 0));
  assert.equal(design({ titular: 'Flores \u{1F338} frescas \u2014 hoy' }).titular, 'Flores frescas, hoy');
});

test('los colores siempre se leen, aunque la ficha pida una mala combinación', () => {
  for (const c of [['#ffffff', '#eeeeee', '#ffff00'], ['#111111', '#222222', '#000080'], ['#808080', '#777777', '#7f7f7f']]) {
    const p = palette({ fondo: c[0]!, tinta: c[1]!, acento: c[2]! });
    assert.ok(contrast(p['tinta']!, p['fondo']!) >= 4.5, `texto ${c}`);
    assert.ok(contrast(p['sobre-acento']!, p['acento']!) >= 4.5, `botón ${c}`);
  }
});

test('la petición de diseño lleva los productos numerados y ningún dato de más', () => {
  const p = designPrompt(folder(), { company: 'Prueba', industry: 'florería', notes: '' });
  assert.match(p, /\n2\|Ramo "azul"\|\?\|Ramos/);
  assert.doesNotMatch(p, /987654321/);
});
