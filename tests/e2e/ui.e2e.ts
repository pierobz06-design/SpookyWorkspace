import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT_DIR } from '../../app/core/config.ts';
import { TaskQueue } from '../../app/core/queue/taskQueue.ts';
import { startServer, type RunningServer } from '../../app/server/start.ts';
import { cleanupTemp, makeTempDir, testConfig } from '../helpers.ts';
import { Browser, findEdge, type Page } from './cdp.ts';

/**
 * Pruebas de extremo a extremo con la interfaz compilada real, el servidor real
 * (base de pruebas temporal) y Edge sin ventana. Capturas en tmp/screenshots para revisión visual.
 */

const SHOTS = path.join(ROOT_DIR, 'tmp', 'screenshots');
const EXPECTED_NAV = ['Inicio', 'Negocios', 'Clientes', 'Proyectos', 'Mensajes', 'Reuniones', 'Agentes IA', 'Finanzas', 'Memoria', 'Configuración'];

let server: RunningServer;
let browser: Browser;
let page: Page;
let base: string;
let stoppedReason: string | null = null;

const skip = !findEdge() || !fs.existsSync(path.join(ROOT_DIR, 'dist', 'web', 'index.html'));

/** Luminancia aproximada de un color CSS rgb(): < 0.3 = oscuro. */
const LUMA = `(c) => { const [r, g, b] = c.match(/\\d+/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }`;
const bgLuma = (selector: string) => `(${LUMA})(getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor)`;

before(async () => {
  if (skip) return;
  fs.rmSync(SHOTS, { recursive: true, force: true });
  const dir = makeTempDir('e2e');
  server = await startServer(testConfig(dir), { onStopped: (r) => (stoppedReason = r) });
  base = `http://127.0.0.1:${server.port}`;
  browser = await Browser.launch(path.join(dir, 'edge-profile'));
  page = browser.page;
  await page.viewport(1280, 800);
  await page.colorScheme('light');
});

after(async () => {
  if (skip) return;
  await browser?.close();
  await server?.stop('fin de pruebas');
  cleanupTemp();
});

test('sin sesión no se muestra la aplicación', { skip }, async () => {
  await page.goto(`${base}/`);
  assert.match(await page.eval<string>('document.body.innerText'), /Sesión no válida/);
});

test('el enlace de sesión abre Inicio con la navegación completa y estados vacíos reales', { skip }, async () => {
  const t0 = Date.now();
  await page.goto(server.sessionUrl);
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  const readyMs = Date.now() - t0;
  assert.ok(readyMs < 2000, `interfaz lista en ${readyMs} ms`);
  assert.equal(await page.eval('location.pathname'), '/', 'la URL ya no contiene el token');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.nav-link .nav-label')].map((e) => e.textContent)`), EXPECTED_NAV);
  assert.equal(await page.eval(`document.querySelector('h1').textContent`), 'Resumen de hoy');
  await page.waitFor(`document.body.innerText.includes('Nada pendiente')`);
  const text = await page.eval<string>('document.querySelector("main").innerText');
  assert.match(text, /Requiere tu atención/);
  assert.match(text, /Trabajo en curso/);
  assert.match(text, /Resultados recientes/);
  assert.match(text, /Ningún agente está trabajando ahora/);
  assert.doesNotMatch(text, /Clínica|S\/1,500|propuestas preparadas/, 'sin datos de ejemplo');
  assert.equal(await page.eval(`document.querySelector('.badge')`), null, 'sin notificaciones falsas');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.menu-btn')).display`), 'none', 'sin botón de menú en escritorio');
  assert.equal(await page.eval(`document.querySelectorAll('main a, main button').length`), 0, 'estado vacío sin enlaces ni botones a funciones inexistentes');
  await page.screenshot(path.join(SHOTS, '01-inicio-vacio-claro.png'));
});

test('Inicio refleja trabajo real de la cola', { skip }, async () => {
  const q = new TaskQueue(server.db);
  q.enqueue({ kind: 'prueba', payload: { title: 'Tarea de prueba interrumpida' }, idempotencyKey: 'e2e-review', resumePolicy: 'verify' });
  q.lease('codex', -1);
  q.recoverExpired();
  q.enqueue({ kind: 'prueba', payload: { title: 'Tarea de prueba en curso' }, idempotencyKey: 'e2e-run' });
  q.lease('Claude');
  const done = q.enqueue({ kind: 'prueba', payload: { title: 'Tarea de prueba terminada' }, idempotencyKey: 'e2e-done' }).task;
  q.lease('Gemini');
  q.complete(done.id, 'Gemini');

  await page.reload();
  await page.waitFor(`document.body.innerText.includes('Tarea de prueba en curso')`);
  const text = await page.eval<string>('document.querySelector("main").innerText');
  assert.match(text, /Revisar tarea interrumpida: Tarea de prueba interrumpida/);
  assert.match(text, /Tarea de prueba terminada/);
  assert.equal(await page.eval(`document.querySelector('.badge').textContent`), '1');
  assert.ok((await page.eval<number>(`(${LUMA})(getComputedStyle(document.querySelector('.status-dot[data-state=running]')).backgroundColor)`)) > 0.2);
  await page.screenshot(path.join(SHOTS, '02-inicio-con-tareas-claro.png'));

  await page.click('.list-box .btn', 'Cancelar');
  await page.waitFor(`!document.body.innerText.includes('Revisar tarea interrumpida')`);
  assert.equal(await page.eval(`document.querySelector('.badge')`), null);
});

test('los cuatro temas se aplican al instante y persisten', { skip }, async () => {
  await page.click('.nav-link', 'Configuración');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Configuración'`);

  await page.click('.segmented label', 'Oscuro');
  await page.waitFor(`document.documentElement.dataset.theme === 'dark'`);
  assert.ok((await page.eval<number>(bgLuma('body'))) < 0.2, 'fondo oscuro');
  await page.reload();
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  assert.equal(await page.eval('document.documentElement.dataset.theme'), 'dark', 'persiste tras recargar');
  assert.equal(await page.eval(`fetch('/api/settings').then((r) => r.json()).then((s) => s.theme)`), 'dark', 'guardado en el servidor');
  await page.screenshot(path.join(SHOTS, '03-configuracion-oscuro.png'));

  await page.click('.segmented label', 'Mixto');
  await page.waitFor(`document.documentElement.dataset.theme === 'mixed'`);
  assert.ok((await page.eval<number>(bgLuma('.sidebar'))) < 0.2, 'menú oscuro');
  assert.ok((await page.eval<number>(bgLuma('.main'))) > 0.9, 'contenido claro');

  await page.click('.segmented label', 'Sistema');
  await page.waitFor(`document.documentElement.dataset.theme === 'system'`);
  await page.colorScheme('dark');
  await page.waitFor(`(${bgLuma('body')}) < 0.2`);
  await page.colorScheme('light');
  await page.waitFor(`(${bgLuma('body')}) > 0.9`);
});

test('pantallas de referencia en oscuro y mixto', { skip }, async () => {
  const q = new TaskQueue(server.db);
  q.enqueue({ kind: 'prueba', payload: { title: 'Tarea de prueba pendiente de revisión' }, idempotencyKey: 'e2e-review-2', resumePolicy: 'verify' });
  q.lease('codex', -1);
  q.recoverExpired();
  for (const theme of ['dark', 'mixed'] as const) {
    await page.eval(`fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme: '${theme}' }) })`);
    await page.eval(`localStorage.setItem('sw.theme', '${theme}')`);
    await page.goto(`${base}/`);
    await page.waitFor(`document.body.innerText.includes('Tarea de prueba en curso')`);
    await page.screenshot(path.join(SHOTS, `04-inicio-${theme}.png`));
  }
});

test('el menú se contrae y lo recuerda', { skip }, async () => {
  assert.ok((await page.eval<number>(`document.querySelector('.sidebar').getBoundingClientRect().width`)) > 150);
  await page.click('.collapse-btn');
  await page.waitFor(`document.querySelector('.sidebar').getBoundingClientRect().width < 60`);
  await page.reload();
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  assert.ok((await page.eval<number>(`document.querySelector('.sidebar').getBoundingClientRect().width`)) < 60);
  await page.screenshot(path.join(SHOTS, '05-menu-contraido.png'));
  await page.click('.collapse-btn');
  await page.waitFor(`document.querySelector('.sidebar').getBoundingClientRect().width > 150`);
});

test('navegación sin recargar y módulos pendientes identificados', { skip }, async () => {
  await page.eval('window.__sinRecarga = true');
  await page.click('.nav-link', 'Proyectos');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Proyectos'`);
  assert.equal(await page.eval('window.__sinRecarga'), true);
  assert.equal(await page.eval('location.pathname'), '/proyectos');
  assert.equal(await page.eval('document.title'), 'Proyectos · SpookyWorkspace');
  assert.equal(await page.eval(`document.activeElement.tagName`), 'H1', 'el foco va al encabezado');
  const text = await page.eval<string>('document.querySelector("main").innerText');
  assert.match(text, /Fase 3/);
  assert.equal(await page.eval(`document.querySelectorAll('main button').length`), 0, 'sin botones falsos');
  await page.eval('history.back()');
  await page.waitFor(`location.pathname === '/'`);
});

test('parada de emergencia y copias desde Configuración', { skip }, async () => {
  await page.click('.nav-link', 'Configuración');
  // El botón se habilita cuando llega el estado del servidor (igual que para una persona).
  await page.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Activar parada') && !b.disabled)`);
  await page.click('button', 'Activar parada de emergencia');
  await page.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Reanudar')`);
  await page.waitFor(`document.querySelector('.badge')?.textContent === '2'`);
  await page.click('.nav-link', 'Inicio');
  await page.waitFor(`document.body.innerText.includes('Parada de emergencia activa')`);
  await page.click('.list-box .btn', 'Reanudar');
  await page.waitFor(`!document.body.innerText.includes('Parada de emergencia activa')`);

  await page.click('.nav-link', 'Configuración');
  await page.waitFor(`document.body.innerText.includes('Aún no hay copias')`);
  await page.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Crear copia') && !b.disabled)`);
  await page.click('button', 'Crear copia');
  await page.waitFor(`document.querySelectorAll('.table tbody tr').length === 1`);
  assert.match(await page.eval<string>('document.body.innerText'), /Copia creada y verificada/);
});

test('búsqueda global con Ctrl+K y estado vacío honesto', { skip }, async () => {
  await page.click('.icon-btn[aria-label^="Buscar"]');
  await page.waitFor(`document.querySelector('dialog').open`);
  await page.type('#global-search', 'reservas');
  await page.waitFor(`document.querySelector('.search-status')?.textContent.includes('Sin resultados')`);
  await page.screenshot(path.join(SHOTS, '06-busqueda.png'));
  await page.press('Escape');
  await page.waitFor(`!document.querySelector('dialog').open`);
});

test('pantalla estrecha: menú deslizable', { skip }, async () => {
  await page.viewport(390, 844);
  await page.goto(`${base}/`);
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.sidebar')).visibility`), 'hidden');
  await page.waitFor(`document.body.innerText.includes('Tarea de prueba pendiente de revisión')`);
  // El texto de cada aviso conserva un ancho legible: las acciones pasan debajo.
  const itemWidth = await page.eval<number>(`document.querySelector('main .list-box .item-main').getBoundingClientRect().width`);
  const vw = await page.eval<number>('document.documentElement.clientWidth');
  assert.ok(itemWidth > 250, `ancho del texto del aviso: ${itemWidth}px (ventana ${vw}px)`);
  await page.screenshot(path.join(SHOTS, '07-movil-inicio.png'));
  await page.click('.menu-btn');
  await page.waitFor(`getComputedStyle(document.querySelector('.sidebar')).visibility === 'visible'`);
  await page.waitFor(`document.querySelector('.sidebar').getBoundingClientRect().left === 0`);
  await page.screenshot(path.join(SHOTS, '08-movil-menu.png'));
  await page.click('.nav-link', 'Memoria');
  await page.waitFor(`getComputedStyle(document.querySelector('.sidebar')).visibility === 'hidden'`);
  assert.equal(await page.eval(`document.querySelector('h1').textContent`), 'Memoria');
  await page.viewport(1280, 800);
});

test('sin errores de consola ni violaciones de seguridad (CSP)', { skip }, () => {
  const relevant = page.errors.filter((e) => !e.includes('401') && !e.includes('Unauthorized'));
  assert.deepEqual(relevant, []);
});

test('cerrar desde la interfaz detiene el servidor', { skip }, async () => {
  await page.click('.nav-link', 'Configuración');
  await page.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Cerrar')`);
  await page.click('button', 'Cerrar');
  await page.waitFor(`document.body.innerText.includes('SpookyWorkspace se cerró')`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(stoppedReason, 'cierre desde la interfaz');
});
