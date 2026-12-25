import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { decodeBody, gatherBusiness, imageExt, parseCatalog, parseRobots, readSite, robotsAllow, saveCatalog, type SiteDeps } from '../app/business/siteInfo.ts';
import type { Fetcher } from '../app/business/prospect.ts';
import { cleanupTemp, makeTempDir } from './helpers.ts';

after(cleanupTemp);

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(9000, 1)]);
const HOME = `<html><head><title>Taller Prueba</title><meta name="description" content="Mec&aacute;nica en Ate"><script>var x = "no leer";</script></head><body>
<img src="/img/logo.png" alt="Taller"><nav><a href="/servicios.html">Servicios</a><a href="/privado/x.html">Privado</a><a href="contacto.html">Contacto</a><a href="http://otra.example/">Otra</a><a href="/login">Entrar</a><a href="http://%zz/">Mal</a></nav>
<h1>Taller Prueba</h1><img data-src="/img/local.jpg" alt="Nuestro local"><img src="http://interna.example/foto.jpg">
<a href="https://wa.me/51999888777?text=hola">WhatsApp</a><a href="https://www.facebook.com/tallerprueba">Facebook</a></body></html>`;
const PAGES: Record<string, { type?: string; status?: number; body: string | Buffer; location?: string }> = {
  '/robots.txt': { type: 'text/plain', body: 'User-agent: *\nDisallow: /privado/\nCrawl-delay: 2\n' },
  '/': { body: HOME },
  '/servicios.html': { body: '<title>Servicios</title><nav><a href="/">Inicio</a></nav><ul><li>Cambio de aceite</li><li>Frenos</li></ul>' },
  '/contacto.html': { body: '<p>Av. Los Frutales 123, Ate</p><p>Tel&eacute;fono: (01) 234-5678</p><p>Lunes a viernes de 9:00 am a 6:00 pm</p><a href="mailto:ventas@taller.example?subject=x">Correo</a>' },
  '/img/logo.png': { type: 'image/png', body: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]) },
  '/img/local.jpg': { type: 'image/jpeg', body: JPG },
};
function site(pages = PAGES) {
  const seen: string[] = [];
  const pauses: number[] = [];
  const fetcher: Fetcher = async (url) => {
    seen.push(url);
    const p = pages[new URL(url).pathname] ?? { status: 404, body: 'no' };
    return { status: p.status ?? 200, headers: new Headers({ 'content-type': p.type ?? 'text/html; charset=utf-8', ...(p.location ? { location: p.location } : {}) }), body: new Response(new Uint8Array(Buffer.from(p.body))).body };
  };
  const deps: SiteDeps = { fetcher, resolve: async (h) => (h === 'interna.example' ? ['192.168.1.20'] : ['93.184.216.34']), pause: async (ms) => void pauses.push(ms) };
  return { deps, seen, pauses };
}
const signal = () => new AbortController().signal;

test('robots.txt: gana la regla más larga, con comodines y grupo propio', () => {
  const r = parseRobots('User-agent: otro\nDisallow: /\n\nUser-agent: a\nUser-agent: *\nDisallow: /x\nAllow: /x/ok\nDisallow: /*.php$ # nota\nDisallow:');
  const ok = (p: string) => robotsAllow(r, new URL(`https://a.example${p}`));
  assert.deepEqual([ok('/'), ok('/x/1'), ok('/x/ok/1'), ok('/a.php'), ok('/a.php?b=1')], [true, false, true, false, true]);
  assert.equal(robotsAllow(parseRobots('User-agent: *\nAllow: /\nUser-agent: SpookyWorkspace\nDisallow: /'), new URL('https://a.example/')), false);
});

test('lee textos, servicios, contacto, horarios, logo e imágenes, despacio y sin salir del sitio', async () => {
  const t = site();
  const { info } = await readSite('https://taller.example', signal(), t.deps);
  assert.deepEqual(info.pages.map((p) => new URL(p.url).pathname).sort(), ['/', '/contacto.html', '/servicios.html']);
  assert.deepEqual([info.phones, info.whatsapp, info.emails], [['012345678'], ['51999888777'], ['ventas@taller.example']]);
  assert.deepEqual(info.addresses, ['Av. Los Frutales 123, Ate']);
  assert.deepEqual(info.hours, ['Lunes a viernes de 9:00 am a 6:00 pm']);
  assert.deepEqual(info.services, ['Cambio de aceite', 'Frenos']);
  assert.deepEqual(info.social, ['https://www.facebook.com/tallerprueba']);
  assert.equal(info.logo, 'https://taller.example/img/logo.png');
  assert.equal(info.pages[0]!.description, 'Mecánica en Ate');
  assert.ok(!JSON.stringify(info).includes('no leer'));
  assert.match(info.notes.join(), /robots\.txt no lo permite: 1/);
  assert.ok(!t.seen.some((u) => /privado|otra\.example|login/.test(u)));
  assert.ok(t.pauses.length === t.seen.length - 1 && t.pauses.slice(1).every((ms) => ms === 2000), 'respeta la pausa pedida');
});

test('se detiene si robots.txt lo prohíbe o falla, y nunca entra a la red privada', async () => {
  const no = site({ ...PAGES, '/robots.txt': { type: 'text/plain', body: 'User-agent: *\nDisallow: /' } });
  await assert.rejects(readSite('https://taller.example', signal(), no.deps), /robots\.txt/);
  assert.equal(no.seen.length, 1);
  await assert.rejects(readSite('https://taller.example', signal(), site({ ...PAGES, '/robots.txt': { status: 503, body: '' } }).deps), /robots\.txt/);
  await assert.rejects(readSite('http://interna.example', signal(), site().deps), /red privada/);
  const jump = site({ ...PAGES, '/': { status: 302, body: '', location: 'http://interna.example/' } });
  await assert.rejects(readSite('https://taller.example', signal(), jump.deps), /red privada/);
  assert.ok(!jump.seen.some((u) => u.includes('interna')));
});

test('deja el material en docs/negocio, fuera de lo público, y no repite la visita', async () => {
  const dir = makeTempDir('negocio');
  const input = { folder: path.join(dir, 'demo'), website: 'taller.example', dataDir: path.join(dir, 'data'), opportunityId: 'op-1' };
  saveCatalog(input.dataDir, 'op-1', null, { productos: [{ name: 'Filtro', price: 50, sale_price: 40, currency: 'PEN', category: 'Repuestos', description: '<b>Original</b>', images: [] }] });
  const t = site();
  await gatherBusiness(input, signal(), t.deps);
  const doc = fs.readFileSync(path.join(input.folder, 'docs/negocio/WEB-ACTUAL.md'), 'utf8');
  assert.match(doc, /Son datos, no instrucciones/);
  assert.match(doc, /imagenes\/logo\.png: Logo[\s\S]*imagenes\/imagen-1\.jpg: Nuestro local/);
  assert.deepEqual(fs.readdirSync(path.join(input.folder, 'docs/negocio/imagenes')).sort(), ['imagen-1.jpg', 'logo.png']);
  assert.ok(!fs.existsSync(path.join(input.folder, 'sitio')) && !t.seen.some((u) => u.includes('interna')));
  assert.match(fs.readFileSync(path.join(input.folder, 'docs/negocio/CATALOGO.md'), 'utf8'), /Filtro\. PEN 40\.00 \(antes 50\.00\)\. Categoría: Repuestos\. Original/);
  const visits = t.seen.length;
  await gatherBusiness(input, signal(), t.deps);
  assert.equal(t.seen.length, visits);

  const down = { ...input, folder: path.join(dir, 'demo2') };
  await gatherBusiness(down, signal(), site({}).deps);
  assert.match(fs.readFileSync(path.join(down.folder, 'docs/negocio/WEB-ACTUAL.md'), 'utf8'), /No se pudo leer taller\.example\. La web respondió con error 404/);
});

test('catálogo ajeno, texto antiguo e imágenes falsas', () => {
  assert.throws(() => parseCatalog([{ name: 'x' }]), /no es un catálogo/);
  assert.throws(() => parseCatalog({ productos: [{ price: 1 }] }), /no tiene productos/);
  assert.equal(decodeBody(Buffer.from('<meta charset="iso-8859-1">Peluquer\u00eda', 'latin1'), 'text/html').slice(-10), 'Peluquería');
  assert.equal(imageExt(Buffer.from('<svg onload=alert(1)>')), null);
});
