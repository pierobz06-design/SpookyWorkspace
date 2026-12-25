import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { ROOT_DIR } from '../../app/core/config.ts';
import type { AgentRunner } from '../../app/core/ai/adapters.ts';
import { PROPOSAL_MARKER } from '../../app/core/ai/prompt.ts';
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
let dir: string;
let projectsRoot: string;
let stoppedReason: string | null = null;

const skip = !findEdge() || !fs.existsSync(path.join(ROOT_DIR, 'dist', 'web', 'index.html'));

/**
 * IA SIMULADA solo para estas pruebas (no gasta cuota): transmite el texto en varios pasos,
 * propone cambios en modo lectura y, al aprobarse, crea un archivo real en el proyecto.
 */
const simulatedAgent: AgentRunner = async (req, cb) => {
  const step = (ms: number) => new Promise((r) => setTimeout(r, ms));
  if (req.agent === 'claude' && req.prompt.includes('PRUEBA_RELEVO')) {
    return { ok: false, text: '', sessionId: null, inputTokens: null, outputTokens: null, costUsdEstimated: null, error: { kind: 'quota', message: 'Claude alcanzó su límite de uso.' } };
  }
  if (req.prompt.includes('PRUEBA_RELEVO')) return { ok: true, text: `Respondo yo (${req.agent}) porque Claude no pudo.`, sessionId: 's2', inputTokens: 10, outputTokens: 5, costUsdEstimated: null, error: null };
  if (req.prompt.includes('REVISIÓN INDEPENDIENTE')) {
    return { ok: true, text: 'El catálogo cumple lo pedido.\n[[VEREDICTO: APROBADO]]', sessionId: null, inputTokens: 700, outputTokens: 20, costUsdEstimated: null, error: null };
  }
  if (req.prompt.includes('Responde SOLO con una lista JSON')) {
    const found = [
      { nombre: 'Negocio de prueba', distrito: 'Ate', web: '', redes: 'https://www.facebook.com/prueba', fuente: 'https://directorio.example/prueba', quejas: ['demora en la atención'] },
      { nombre: 'Otro de prueba', distrito: 'Ate', web: '', redes: '', fuente: 'https://directorio.example/otro', quejas: [] },
    ];
    return { ok: true, text: JSON.stringify(found), sessionId: null, inputTokens: 10, outputTokens: 5, costUsdEstimated: null, error: null };
  }
  cb.onSession?.('sesion-simulada');
  if (req.access === 'read') {
    const full = 'Propongo crear catalogo.html con la lista de productos y el carrito.';
    // Ritmo parecido al de una IA real, para que la interfaz llegue a mostrar el texto a medias.
    for (let i = 10; i <= full.length; i += 8) {
      cb.onText?.(full.slice(0, i));
      await step(450);
    }
    return { ok: true, text: `${full}\n${PROPOSAL_MARKER}`, sessionId: 'sesion-simulada', inputTokens: 1200, outputTokens: 40, costUsdEstimated: null, error: null };
  }
  fs.writeFileSync(path.join(req.cwd, 'catalogo.html'), '<h1>Catálogo</h1>\n');
  await step(200);
  return { ok: true, text: 'Creé catalogo.html. Ábrelo en el navegador para comprobarlo.', sessionId: 'sesion-simulada', inputTokens: 900, outputTokens: 30, costUsdEstimated: null, error: null };
};

/** Luminancia aproximada de un color CSS rgb(): < 0.3 = oscuro. */
const LUMA = `(c) => { const [r, g, b] = c.match(/\\d+(\\.\\d+)?/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }`;
const bgLuma = (selector: string) => `(${LUMA})(getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor)`;
const hasButton = (text: string) => `[...document.querySelectorAll('button')].some((b) => b.textContent.includes(${JSON.stringify(text)}) && !b.disabled)`;
const bodyHas = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const settle = () => new Promise((r) => setTimeout(r, 250));

before(async () => {
  if (skip) return;
  fs.rmSync(SHOTS, { recursive: true, force: true });
  dir = makeTempDir('e2e');
  projectsRoot = path.join(dir, 'SpookyProjects');
  server = await startServer(testConfig(dir), { onStopped: (r) => (stoppedReason = r), agentRunner: simulatedAgent });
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
  await cleanupTemp();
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
  await page.waitFor(bodyHas('Todo al día'));
  const text = await page.eval<string>('document.querySelector("main").innerText');
  for (const t of ['Requiere tu atención', 'Trabajo en curso', 'Resultados recientes', 'Nada en ejecución']) assert.ok(text.includes(t), t);
  assert.doesNotMatch(text, /Clínica|S\/1,500|propuestas preparadas/, 'sin datos de ejemplo');
  assert.equal(await page.eval(`document.querySelector('.badge')`), null, 'sin notificaciones falsas');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.menu-btn')).display`), 'none', 'sin botón de menú en escritorio');
  assert.equal(await page.eval(`document.querySelectorAll('main a, main button').length`), 0, 'estado vacío sin enlaces ni botones a funciones inexistentes');
  await settle();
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
  await page.waitFor(bodyHas('Tarea de prueba en curso'));
  const text = await page.eval<string>('document.querySelector("main").innerText');
  assert.match(text, /Revisar tarea interrumpida: Tarea de prueba interrumpida/);
  assert.match(text, /Tarea de prueba terminada/);
  assert.equal(await page.eval(`document.querySelector('.badge').textContent`), '1');
  assert.ok((await page.eval<number>(`(${LUMA})(getComputedStyle(document.querySelector('.status-dot[data-state=running]')).backgroundColor)`)) > 0.2);
  await settle();
  await page.screenshot(path.join(SHOTS, '02-inicio-con-tareas-claro.png'));

  await page.click('main .group .btn', 'Cancelar');
  await page.waitFor(`!${bodyHas('Revisar tarea interrumpida')}`);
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
  await page.waitFor(hasButton('Activar parada'));
  await settle();
  await page.screenshot(path.join(SHOTS, '03-configuracion-oscuro.png'));

  await page.click('.segmented label', 'Mixto');
  await page.waitFor(`document.documentElement.dataset.theme === 'mixed'`);
  assert.ok((await page.eval<number>(bgLuma('.main'))) > 0.9, 'contenido claro');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.sidebar')).colorScheme`), 'dark', 'menú oscuro');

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
    await page.waitFor(bodyHas('Tarea de prueba en curso'));
    await settle();
    await page.screenshot(path.join(SHOTS, `04-inicio-${theme}.png`));
  }
  await page.eval(`fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ theme: 'light' }) })`);
  await page.eval(`localStorage.setItem('sw.theme', 'light')`);
});

test('el menú se contrae y lo recuerda', { skip }, async () => {
  await page.goto(`${base}/`);
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  assert.ok((await page.eval<number>(`document.querySelector('.sidebar').getBoundingClientRect().width`)) > 150);
  await page.click('.collapse-btn');
  await page.waitFor(`document.querySelector('.sidebar').getBoundingClientRect().width < 70`);
  await page.reload();
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  assert.ok((await page.eval<number>(`document.querySelector('.sidebar').getBoundingClientRect().width`)) < 70);
  await page.click('.collapse-btn');
  await page.waitFor(`document.querySelector('.sidebar').getBoundingClientRect().width > 150`);
});

test('navegación sin recargar: título, foco y todos los módulos disponibles', { skip }, async () => {
  await page.eval('window.__sinRecarga = true');
  await page.click('.nav-link', 'Finanzas');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Finanzas'`);
  await page.waitFor(`document.activeElement.tagName === 'H1'`);
  assert.equal(await page.eval('window.__sinRecarga'), true);
  assert.equal(await page.eval('location.pathname'), '/finanzas');
  assert.equal(await page.eval('document.title'), 'SpookyWorkspace · Finanzas', 'el título empieza por el nombre de la app');
  assert.match(await page.eval<string>('document.querySelector("main").innerText'), /Aún no hay movimientos/);
  assert.doesNotMatch(await page.eval<string>('document.querySelector("nav").innerText + document.querySelector("nav").innerHTML'), /en desarrollo, Fase/);
  await page.eval('history.back()');
  await page.waitFor(`location.pathname === '/'`);
});

test('parada de emergencia y copias desde Configuración', { skip }, async () => {
  await page.click('.nav-link', 'Configuración');
  await page.waitFor(hasButton('Activar parada'));
  await page.click('button', 'Activar parada de emergencia');
  await page.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Reanudar')`);
  await page.waitFor(`document.querySelector('.badge')?.textContent === '2'`);
  await page.click('.nav-link', 'Inicio');
  await page.waitFor(bodyHas('Parada de emergencia activa'));
  await page.click('main .group .btn', 'Reanudar');
  await page.waitFor(`!${bodyHas('Parada de emergencia activa')}`);

  await page.click('.nav-link', 'Configuración');
  await page.waitFor(bodyHas('Aún no hay copias'));
  await page.waitFor(hasButton('Crear copia'));
  await page.click('button', 'Crear copia');
  await page.waitFor(`document.querySelectorAll('.backup-row').length === 1`);
  assert.match(await page.eval<string>('document.body.innerText'), /Copia creada y verificada/);
});

// ---------- Fase 3: proyectos ----------

test('proyectos: estado vacío útil y creación real de un proyecto con carpeta', { skip }, async () => {
  await page.eval(`fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectsDefaultRoot: ${JSON.stringify(projectsRoot)} }) })`);
  await page.goto(`${base}/proyectos`);
  await page.waitFor(bodyHas('Aún no tienes proyectos'));
  await settle();
  await page.screenshot(path.join(SHOTS, '10-proyectos-vacio.png'));

  await page.click('.empty-actions .btn', 'Nuevo proyecto');
  await page.waitFor(`document.querySelector('dialog.sheet[open]')`);
  await page.type('#np-name', 'Tienda online');
  await page.waitFor(`document.querySelector('.field-help.mono')?.textContent.includes('Tienda online')`);
  await settle();
  await page.screenshot(path.join(SHOTS, '11-nuevo-proyecto.png'));
  await page.click('dialog[open] .btn-primary');
  await page.waitFor(`location.pathname.startsWith('/proyectos/') && document.querySelector('h1')?.textContent === 'Tienda online'`);
  assert.ok(fs.existsSync(path.join(projectsRoot, 'Tienda online')), 'la carpeta real existe');
  assert.equal(await page.eval('document.title'), 'SpookyWorkspace · Tienda online');
});

test('chat con IA: respuesta en vivo, propuesta y aplicación solo tras aprobar', { skip }, async () => {
  await page.waitFor(bodyHas('Empieza la conversación'));
  await page.waitFor(`document.querySelectorAll('.composer-bar label').length === 4`, 15_000);
  await page.type('#composer', 'Necesito un catálogo con carrito y pagos.');
  await page.press('Enter');
  await page.waitFor(`document.querySelectorAll('.msg-user').length === 1`);
  assert.ok((await page.eval<number>(bgLuma('.msg-user'))) < 0.6, 'el mensaje del usuario (texto blanco) tiene fondo de color');
  // Texto parcial: la respuesta se ve mientras se genera.
  await page.waitFor(`(() => { const t = document.querySelector('.msg-assistant')?.textContent ?? ''; return t.length > 5 && !t.includes('carrito.'); })()`, 8000);
  await page.waitFor(`document.querySelector('.msg-assistant[data-status=proposal]')`, 10_000);
  assert.doesNotMatch(await page.eval<string>('document.querySelector(".messages").innerText'), /PROPUESTA/, 'la marca interna no se muestra');
  const folder = path.join(projectsRoot, 'Tienda online');
  assert.equal(fs.existsSync(path.join(folder, 'catalogo.html')), false, 'nada se escribe sin aprobación');
  await settle();
  await page.screenshot(path.join(SHOTS, '12-chat-propuesta.png'));

  await page.click('.msg-actions .btn-primary', 'Aprobar y aplicar');
  await page.waitFor(bodyHas('Creé catalogo.html'), 10_000);
  assert.ok(fs.existsSync(path.join(folder, 'catalogo.html')), 'el archivo se creó tras aprobar');
  assert.match(await page.eval<string>('document.querySelector(".messages").innerText'), /Aprobada y aplicada/);
  // Tarea delicada (pagos): plan, ejecución y revisión, con el resumen del equipo a la vista.
  await page.waitFor(bodyHas('Trabajo en equipo terminado'), 15_000);
  await page.waitFor(`document.querySelector('.team-panel')?.textContent.includes('terminado')`, 10_000);
  await page.click('.team-panel summary');
  const panel = await page.eval<string>('document.querySelector(".team-panel").textContent');
  for (const t of ['Planificó: Claude', 'Aplicó: Codex', 'Revisó: Claude', 'tokens']) assert.ok(panel.includes(t), `${t} en: ${panel}`);
  assert.doesNotMatch(await page.eval<string>('document.querySelector(".messages").innerText'), /VEREDICTO/);
  await settle();
  await page.screenshot(path.join(SHOTS, '12-chat-aplicado.png'));
});

test('relevo visible: si Claude agota la cuota, otra IA continúa y se explica en el chat', { skip }, async () => {
  await page.click('.composer-bar label', 'Claude'); // en Auto la atendería Gemini
  await page.type('#composer', 'Pregunta general PRUEBA_RELEVO');
  await page.press('Enter');
  await page.waitFor(bodyHas('Continúa Gemini automáticamente'), 15_000);
  await page.waitFor(bodyHas('porque Claude no pudo'), 15_000);
  assert.match(await page.eval<string>('document.querySelector(".messages").innerText'), /Relevo: continúa Gemini/);
  await settle();
  await page.screenshot(path.join(SHOTS, '17-chat-relevo.png'));
  await page.eval("fetch('/api/agents/claude/resume', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })");
});

test('Agentes IA: estado real de cada proveedor y actividad registrada', { skip }, async () => {
  await page.click('.nav-link', 'Agentes IA');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Agentes IA'`);
  await page.waitFor(bodyHas('Antigravity CLI'), 20_000);
  const text = await page.eval<string>('document.querySelector("main").innerText');
  for (const t of ['Claude', 'Codex', 'Gemini', 'Actividad reciente']) assert.ok(text.includes(t), t);
  assert.equal(await page.eval(`document.querySelectorAll('main .switch').length`), 5, '3 IA + relevo automático + trabajo nocturno');
  assert.match(text, /Presupuesto/);
  assert.match(text, /solo lectura/);
  assert.match(text, /con cambios/);
  await settle();
  await page.screenshot(path.join(SHOTS, '16-agentes.png'));
  await page.eval('history.back()');
  await page.waitFor(`location.pathname.startsWith('/proyectos/')`);
});

test('archivos: se ven los cambios hechos fuera de la app (como guardar en VS Code)', { skip }, async () => {
  const folder = path.join(projectsRoot, 'Tienda online');
  fs.mkdirSync(path.join(folder, 'src'));
  fs.writeFileSync(path.join(folder, 'src', 'index.html'), '<!doctype html>\n<h1>Tienda</h1>\n');
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ scripts: { dev: 'vite', test: 'node --test' } }, null, 2));
  await page.click('.segmented button', 'Archivos');
  await page.waitFor(`[...document.querySelectorAll('.tree .tree-name')].some((e) => e.textContent === 'src')`);
  await page.click('.tree .row', 'src');
  await page.waitFor(`[...document.querySelectorAll('.tree .tree-name')].some((e) => e.textContent === 'index.html')`);
  await page.click('.tree .row', 'index.html');
  await page.waitFor(`document.querySelector('.code')?.innerText.includes('<h1>Tienda</h1>')`);
  // Descargar (§38): el enlace entrega el archivo tal cual.
  const downloaded = await page.eval<string>(`(async () => { const a = [...document.querySelectorAll('a.btn')].find((x) => x.textContent.includes('Descargar')); const r = await fetch(a.href); return r.headers.get('content-disposition') + '|' + (await r.text()); })()`);
  assert.match(downloaded, /^attachment;.*index\.html.*\|<!doctype html>\n<h1>Tienda<\/h1>/s);
  await settle();
  await page.screenshot(path.join(SHOTS, '13-archivos.png'));

  // Búsqueda en el código: el índice se actualizó solo al guardarse los archivos.
  await page.type('input[aria-label="Buscar en el código"]', 'Tienda');
  await page.waitFor(`[...document.querySelectorAll('[aria-label="Resultados en el código"] .row-title')].some((e) => e.textContent.startsWith('src/index.html'))`, 10_000);

  await new Promise((r) => setTimeout(r, 1800)); // el vigilante agrupa los cambios cada 1,5 s
  await page.click('.segmented button', 'Historial');
  await page.waitFor(bodyHas('fuera de SpookyWorkspace'), 6000);
});

test('ejecución: comando real con salida en vivo y estado', { skip }, async () => {
  await page.click('.segmented button', 'Ejecución');
  await page.waitFor(bodyHas('Aún no has ejecutado nada'));
  await page.waitFor(bodyHas('npm run dev'), 5000); // sugerencias reales de package.json (se cargan aparte)
  await page.type('input[aria-label="Comando"]', 'echo Compilación lista en http://localhost:5173/');
  await page.click('button.btn-primary', 'Ejecutar');
  await page.waitFor(`document.querySelector('.console')?.textContent.includes('Compilación lista')`, 8000);
  await page.waitFor(bodyHas('Terminó bien'), 8000);
  await page.waitFor(`[...document.querySelectorAll('a.btn')].some((a) => a.href === 'http://localhost:5173/')`);
  await settle();
  await page.screenshot(path.join(SHOTS, '14-ejecucion.png'));
});

test('ajustes del proyecto: supervisión y quitar sin borrar archivos', { skip }, async () => {
  await page.click('.segmented button', 'Ajustes');
  await page.waitFor(bodyHas('Modo de supervisión'));
  await page.click('label.row', 'Auditoría');
  await page.waitFor(bodyHas('Modo cambiado a Auditoría'));
  await page.click('#ps-review');
  await page.waitFor(bodyHas('Revisión independiente activada'));
  assert.equal(await page.eval(`document.querySelector('#ps-review').checked`), true);
  await page.type('#ps-confirm', 'Tienda online');
  await page.click('button.btn-danger', 'Quitar');
  await page.waitFor(`location.pathname === '/proyectos'`);
  await page.waitFor(bodyHas('Aún no tienes proyectos'));
  assert.ok(fs.existsSync(path.join(projectsRoot, 'Tienda online', 'src', 'index.html')), 'los archivos del usuario siguen ahí');
});

test('importar una carpeta existente escribiendo su ruta', { skip }, async () => {
  const existing = path.join(dir, 'Trabajo final');
  fs.mkdirSync(existing);
  fs.writeFileSync(path.join(existing, 'informe.md'), '# Informe');
  await page.click('.empty-actions .btn', 'Importar carpeta');
  await page.waitFor(`document.querySelector('dialog.sheet[open] #ip-path')`);
  await page.type('#ip-path', existing);
  await page.eval(`(() => { const s = document.querySelector('#ip-kind'); s.value = 'academic'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.click('dialog[open] .btn-primary');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Trabajo final'`);
  await page.goto(`${base}/proyectos`);
  await page.waitFor(`document.querySelectorAll('main a.row').length === 1`);
  await settle();
  await page.screenshot(path.join(SHOTS, '15-proyectos-lista.png'));
});

test('búsqueda global con Ctrl+K encuentra proyectos', { skip }, async () => {
  await page.click('.search-trigger');
  await page.waitFor(`document.querySelector('dialog.search-dialog').open`);
  await page.type('#global-search', 'trabajo');
  await page.waitFor(`document.querySelectorAll('.search-results a').length >= 1`);
  await settle();
  await page.screenshot(path.join(SHOTS, '06-busqueda.png'));
  await page.press('Escape');
  await page.waitFor(`!document.querySelector('dialog.search-dialog').open`);
});

test('pantalla estrecha: menú deslizable y contenido legible', { skip }, async () => {
  await page.viewport(390, 844);
  await page.goto(`${base}/`);
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.sidebar')).visibility`), 'hidden');
  await page.waitFor(bodyHas('Tarea de prueba pendiente de revisión'));
  const itemWidth = await page.eval<number>(`document.querySelector('main .group .row-main').getBoundingClientRect().width`);
  assert.ok(itemWidth > 250, `ancho del texto del aviso: ${itemWidth}px`);
  await settle();
  await page.screenshot(path.join(SHOTS, '07-movil-inicio.png'));
  await page.click('.menu-btn');
  await page.waitFor(`getComputedStyle(document.querySelector('.sidebar')).visibility === 'visible'`);
  await page.waitFor(`document.querySelector('.sidebar').getBoundingClientRect().left === 0`);
  await page.screenshot(path.join(SHOTS, '08-movil-menu.png'));
  await page.click('.nav-link', 'Memoria');
  await page.waitFor(`getComputedStyle(document.querySelector('.sidebar')).visibility === 'hidden'`);
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Memoria'`);
  await page.viewport(1280, 800);
});

test('CRM: negocio, empresa, oportunidad y bloqueo de contacto sin consentimiento', { skip }, async () => {
  const set = (sel: string, value: string) =>
    page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
  await page.click('.nav-link', 'Negocios');
  await page.waitFor(bodyHas('Aún no tienes negocios'));
  await page.click('.empty-actions .btn', 'Nuevo negocio');
  await page.waitFor(`document.querySelector('dialog[open] #bz-name')`);
  await page.type('#bz-name', 'Agencia web');
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn-primary')].some((b) => b.textContent.includes('Guardar') && !b.disabled)`);
  await page.click('dialog[open] .btn-primary', 'Guardar');
  await page.waitFor(bodyHas('0 empresas'));

  await page.click('.nav-link', 'Clientes');
  await page.waitFor(bodyHas('Aún no hay clientes'));
  await page.click('.empty-actions .btn', 'Registrar empresa');
  await page.waitFor(`document.querySelector('dialog[open] #co-name')`);
  await page.type('#co-name', 'Clínica Sonrisa');
  await set('#co-ruc', '20601234567');
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn-primary')].some((b) => b.textContent.includes('Registrar') && !b.disabled)`);
  await page.click('dialog[open] .btn-primary', 'Registrar');
  await page.waitFor(bodyHas('Añadir contacto'));
  await page.click('dialog[open] .btn', 'Cerrar');
  await page.waitFor(`!document.querySelector('dialog[open]')`);

  await page.click('.page-header .btn-primary', 'Oportunidad');
  await page.waitFor(`document.querySelector('dialog[open] #op-title')`);
  await page.type('#op-title', 'Web con reservas');
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn-primary')].some((b) => b.textContent.includes('Crear') && !b.disabled)`);
  await page.click('dialog[open] .btn-primary', 'Crear');
  await page.waitFor(`document.querySelector('dialog[open] .sheet-title')?.textContent === 'Web con reservas'`);
  await set('#op-stage', 'contacted');
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn-primary')].some((b) => b.textContent.includes('Guardar') && !b.disabled)`);
  await page.click('dialog[open] .btn-primary', 'Guardar');
  await page.waitFor(bodyHas('consentimiento registrado y sin baja'));
  await settle();
  await page.screenshot(path.join(SHOTS, '19-crm-bloqueo.png'));
  await page.click('dialog[open] .btn', 'Cerrar');
  await page.waitFor(bodyHas('Web con reservas'));
  await settle();
  await page.screenshot(path.join(SHOTS, '20-crm-lista.png'));
});

test('flujo comercial: cotización con motor de precios, aprobación y demo privada', { skip }, async () => {
  const set = (sel: string, value: string) =>
    page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.clickUntil('.crm-row', 'Web con reservas', `document.querySelector('dialog[open]')`);
  await page.waitFor(bodyHas('Demo y cotización'));
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn')].some((b) => b.textContent.includes('Nueva cotización'))`);
  await page.click('dialog[open] .btn', 'Nueva cotización');
  await page.waitFor(`document.querySelector('#qt-hour')`);
  await set('#qt-hour', '20');
  // 36 h × S/ 20 = S/ 720; +15 % = S/ 828 (mínimo); ×1,30 = S/ 1 076,40 (recomendado)
  await page.waitFor(`document.querySelector('.quote-summary').innerText.replace(/[^0-9]/g, '').includes('107640')`);
  await set('#qt-offer', '500');
  await page.waitFor(bodyHas('por debajo del mínimo'));
  await settle();
  await page.screenshot(path.join(SHOTS, '21-cotizacion.png'));
  await page.click('dialog[open] .btn-primary', 'Guardar cotización');
  await page.waitFor(bodyHas('Bajo el mínimo'));
  await page.click('dialog[open] .btn', 'Marcar enviada');
  await page.waitFor(bodyHas('apruébala antes de enviarla'));
  await page.click('dialog[open] .btn', 'Aprobar');
  await page.waitFor(bodyHas('Cotización aprobada'));
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn')].some((b) => b.textContent.includes('Crear demo privada') && !b.disabled)`);
  await page.click('dialog[open] .btn', 'Crear demo privada');
  await page.waitFor(bodyHas('Demo privada creada'));
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn')].some((b) => b.textContent.includes('Abrir demo'))`);
  const proposal = await page.eval<{ status: number; type: string; body: string }>(
    `(async () => { const a = [...document.querySelectorAll('dialog[open] a')].find((x) => x.textContent.includes('Descargar propuesta')); const r = await fetch(a.href); return { status: r.status, type: r.headers.get('content-type'), body: await r.text() }; })()`,
  );
  assert.equal(proposal.status, 200);
  assert.match(proposal.type, /text\/html/);
  assert.ok(proposal.body.includes('Clínica Sonrisa') && !proposal.body.includes('Margen'));
  await page.click('dialog[open] .btn', 'Cerrar');
  await page.waitFor(`!document.querySelector('dialog[open]')`);
});

test('comunicación: política obligatoria, mensaje recibido, borrador y bloqueo sin consentimiento', { skip }, async () => {
  const setVal = (sel: string, value: string) =>
    page.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.clickUntil('.crm-row', 'Web con reservas', `document.querySelector('dialog[open]')`);
  await page.waitFor(bodyHas('desactivada hasta que configures tu política'));
  await page.click('dialog[open] .btn', 'Configurar política');
  await page.waitFor(`document.querySelector('#pol-name:not([disabled])')`);
  await setVal('#pol-name', 'Piero');
  await setVal('#pol-notice', 'Uso tus datos solo para atender tu solicitud; puedes pedir la baja cuando quieras.');
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn-primary')].some((b) => b.textContent.includes('Guardar política') && !b.disabled)`);
  await page.click('dialog[open] .btn-primary', 'Guardar política');
  await page.waitFor(`!document.querySelector('#pol-name')?.closest('dialog[open]')`);
  // La hoja de la oportunidad sigue abierta y recarga su estado: el aviso desaparece.
  await page.waitFor(`document.querySelector('[aria-label="Mensaje"]') && !document.body.innerText.includes('desactivada hasta que configures')`);
  await setVal('[aria-label="Mensaje"]', 'Hola, ¿cuánto costaría la web? Por favor no me llamen, solo correo.');
  await page.click('dialog[open] .btn', 'Registrar lo que recibí');
  await page.waitFor(`document.querySelector('.msg[data-dir="in"]')`);
  await setVal('[aria-label="Mensaje"]', 'Hola, gracias por escribir. Te envío la propuesta por correo.');
  await page.click('dialog[open] .btn', 'Guardar borrador');
  await page.waitFor(`document.querySelector('.msg[data-status="draft"]')`);
  await page.waitFor(bodyHas('Elige a qué contacto va dirigido'));
  await page.click('dialog[open] .btn', 'Ya lo envié');
  await page.waitFor(`document.querySelector('dialog[open] .notice[data-tone="danger"]')?.textContent.includes('contacto')`);
  await settle();
  await page.eval(`document.querySelector('.msg-list').scrollIntoView()`);
  await page.screenshot(path.join(SHOTS, '22-conversacion.png'));
  await page.click('dialog[open] .btn', 'Cerrar');
  await page.waitFor(`!document.querySelector('dialog[open]')`);
});

test('mensajes y reuniones: bandeja real y paquete de archivos (PPTX, DOCX, PDF) en la carpeta de la demo', { skip }, async () => {
  await page.click('.nav-link', 'Mensajes');
  await page.waitFor(bodyHas('Espera respuesta'));
  await page.click('.nav-link', 'Reuniones');
  await page.waitFor(bodyHas('Aún no hay reuniones'));
  await page.waitFor(`[...document.querySelectorAll('.empty-actions .btn-primary')].some((b) => b.textContent.includes('Nueva reunión'))`);
  await page.click('.empty-actions .btn-primary', 'Nueva reunión');
  await page.waitFor(`document.querySelector('dialog[open] #mt-obj')`);
  await page.type('#mt-obj', 'Presentar la demo');
  await page.click('dialog[open] .btn-primary', 'Crear');
  await page.waitFor(bodyHas('Generar archivos'));
  await page.click('dialog[open] .btn-primary', 'Generar archivos');
  await page.waitFor(bodyHas('presentacion.pptx'), 30000);
  assert.ok(await page.eval<boolean>(`['guion.docx', 'preparacion-PRIVADA.docx', 'cotizacion-COT-', '.pdf'].every((t) => document.body.innerText.includes(t))`));
  const dir = fs.readdirSync(path.join(projectsRoot), { recursive: true }).map(String).filter((f) => f.includes('reuniones'));
  assert.ok(dir.some((f) => f.endsWith('presentacion.pptx')), 'el archivo existe de verdad en la carpeta de la demo');
  await settle();
  await page.screenshot(path.join(SHOTS, '23-reunion.png'));
  await page.click('dialog[open] .btn', 'Cerrar');
  await page.waitFor(bodyHas('1 archivos listos') + ' || ' + bodyHas('archivos listos'));
});

test('finanzas: cobro real, pendiente y resultado del mes', { skip }, async () => {
  await page.click('.nav-link', 'Finanzas');
  await page.waitFor(bodyHas('Aún no hay movimientos'));
  await page.click('.page-header .btn-primary', 'Movimiento');
  await page.waitFor(`document.querySelector('dialog[open] #fe-desc')`);
  await page.type('#fe-desc', 'Adelanto web Clínica Sonrisa');
  await page.type('#fe-amount', '700');
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn-primary')].some((b) => b.textContent.includes('Guardar') && !b.disabled)`);
  await page.click('dialog[open] .btn-primary', 'Guardar');
  await page.waitFor(bodyHas('Adelanto web Clínica Sonrisa'));
  await page.waitFor(`document.querySelector('.fin-card strong').innerText.replace(/[^0-9]/g, '') === '70000'`);
  await settle();
  await page.screenshot(path.join(SHOTS, '24-finanzas.png'));
});

test('trabajo nocturno: desactivado por defecto, objetivo por proyecto y activación explícita', { skip }, async () => {
  await page.click('.nav-link', 'Agentes IA');
  await page.waitFor(`document.querySelector('[aria-label="Activar trabajo nocturno"]')`);
  assert.equal(await page.eval<boolean>(`document.querySelector('[aria-label="Activar trabajo nocturno"]').checked`), false);
  await page.waitFor(`[...document.querySelectorAll('.btn')].some((b) => b.textContent.includes('Añadir objetivo') && !b.disabled)`);
  await page.click('.btn', 'Añadir objetivo');
  await page.waitFor(`document.querySelector('dialog[open] #nj-title')`);
  await page.type('#nj-title', 'Pruebas nocturnas');
  await page.type('#nj-instr', 'Ejecuta las pruebas y propone arreglos para los fallos');
  await page.waitFor(`[...document.querySelectorAll('dialog[open] .btn-primary')].some((b) => b.textContent.includes('Guardar') && !b.disabled)`);
  await page.click('dialog[open] .btn-primary', 'Guardar');
  await page.waitFor(bodyHas('Pruebas nocturnas'));
  await page.click('[aria-label="Activar trabajo nocturno"]');
  await page.waitFor(`document.querySelector('[aria-label="Activar trabajo nocturno"]').checked`);
  await page.click('[aria-label="Activar trabajo nocturno"]');
  await page.waitFor(`!document.querySelector('[aria-label="Activar trabajo nocturno"]').checked`);

  // Enviar a la nube (Fase 15): la comprobación previa explica qué falta y no deja enviar.
  await page.click('.crm-row', 'Pruebas nocturnas');
  await page.waitFor(`document.querySelector('dialog[open] #nj-title')`);
  await page.click('dialog[open] .btn', 'Enviar a la nube');
  await page.waitFor(`document.querySelector('dialog[open] #cl-agent')`);
  await page.waitFor(bodyHas('Claude Code no está instalado'), 8000);
  assert.equal(await page.eval<boolean>(`[...document.querySelectorAll('dialog[open] .btn-primary')].find((b) => b.textContent.includes('Enviar ahora')).disabled`), true);
  await page.press('Escape');
  await page.waitFor(`!document.querySelector('dialog[open] #cl-agent')`);
});

test('investigar una idea: crea el proyecto de investigación y abre su chat con el encargo', { skip }, async () => {
  await page.click('.nav-link', 'Negocios');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Negocios'`);
  await page.click('.btn', 'Investigar una idea');
  await page.waitFor(`document.querySelector('dialog[open] #rs-topic')`);
  await page.type('#rs-topic', 'Mantenimiento web para clínicas');
  await page.click('dialog[open] .btn-primary', 'Empezar investigación');
  await page.waitFor(`location.pathname.startsWith('/proyectos/') && document.querySelector('h1')?.textContent.includes('Investigación: Mantenimiento web para clínicas')`, 15_000);
  await page.waitFor(bodyHas('HIPÓTESIS'), 15_000);
});

test('memoria: guardar un recuerdo validado y rechazar secretos', { skip }, async () => {
  await page.click('.nav-link', 'Memoria');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Memoria'`);
  await page.type('textarea[aria-label="Recuerdo"]', 'contraseña: gatito1234');
  await page.click('button.btn-primary', 'Guardar recuerdo');
  await page.waitFor(bodyHas('nunca guarda secretos'));
  await page.eval(`(() => { const t = document.querySelector('textarea[aria-label="Recuerdo"]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await page.type('textarea[aria-label="Recuerdo"]', 'Prefiero explicaciones paso a paso con ejemplos en soles');
  await page.click('button.btn-primary', 'Guardar recuerdo');
  await page.waitFor(bodyHas('Prefiero explicaciones paso a paso'));
  assert.match(await page.eval<string>('document.querySelector("main").innerText'), /Validado/);
  await settle();
  await page.screenshot(path.join(SHOTS, '18-memoria.png'));
});

test('buscador de clientes: buscar, descartar y aprobar un negocio', { skip }, async () => {
  await page.click('.nav-link', 'Clientes');
  await page.waitFor(hasButton('Buscar clientes'));
  await page.click('.page-header .btn', 'Buscar clientes');
  await page.waitFor(bodyHas('Aún no has buscado'));
  await page.type('input[aria-label="Rubro"]', 'restaurantes');
  await page.type('input[aria-label="Zona"]', 'Ate');
  await page.waitFor(`!document.querySelector('form .btn-primary').disabled`);
  await page.click('form .btn-primary', 'Buscar');
  await page.waitFor(bodyHas('Negocio de prueba'), 15_000);
  const text = await page.eval<string>('document.querySelector("main").innerText');
  for (const t of ['Solo se encontraron redes sociales', 'Sugerencia', 'Sistema para el personal', 'no son un diagnóstico', 'falta la clave de Google Places']) assert.ok(text.includes(t), t);
  assert.deepEqual(await page.eval(A11Y_AUDIT), []);
  await settle();
  await page.screenshot(path.join(SHOTS, '30-buscador.png'));
  await page.viewport(390, 844);
  await settle();
  assert.ok(await page.eval<boolean>('document.documentElement.scrollWidth <= window.innerWidth'), 'sin desplazamiento horizontal');
  await page.screenshot(path.join(SHOTS, '31-buscador-movil.png'));
  await page.viewport(1280, 800);
  await page.click('button[aria-label="Descartar Otro de prueba"]');
  await page.waitFor(`!${bodyHas('Otro de prueba')}`);
  await page.click('button[aria-label="Aprobar Negocio de prueba"]');
  await page.waitFor(`document.querySelector('dialog[open] #pr-name')?.value === 'Negocio de prueba'`);
  await settle();
  await page.screenshot(path.join(SHOTS, '32-buscador-aprobar.png'));
  await page.click('dialog[open] .btn-primary', 'Registrar');
  await page.waitFor(bodyHas('Empresa y oportunidad registradas'));
  await page.waitFor(hasButton('Ver oportunidad'));
  await page.click('.btn', 'Ver oportunidad');
  await page.waitFor(`document.querySelector('dialog[open] .sheet-title')?.textContent === 'Página web'`);
  await page.waitFor(hasButton('Hacer web demo'));
  await page.eval(`(() => { const i = document.querySelector('input[aria-label="Archivo del catálogo"]'); const d = new DataTransfer(); d.items.add(new File([JSON.stringify({ productos: [{ name: 'Producto de prueba', price: 10 }] })], 'catalogo.json')); i.files = d.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.waitFor(bodyHas('Material importado: 1 producto.'));
  await page.screenshot(path.join(SHOTS, '35-catalogo.png'));
  await page.click('dialog[open] .btn', 'Cerrar');
});

test('claves de servicios y lecciones', { skip }, async () => {
  const fake = 'clave-falsa-solo-de-prueba-123';
  await page.click('.nav-link', 'Configuración');
  await page.waitFor(`document.querySelector('#key-pexels')`);
  await page.type('#key-pexels', fake);
  await page.click('button[aria-label="Guardar clave de Pexels"]');
  await page.waitFor(bodyHas('Clave guardada en este equipo'));
  assert.equal(await page.eval(`document.documentElement.outerHTML.includes('${fake}') || document.querySelector('#key-pexels').value !== ''`), false);
  await page.eval(`document.querySelector('#keys-title').scrollIntoView()`);
  await settle();
  await page.screenshot(path.join(SHOTS, '33-claves.png'));
  await page.click('button[aria-label="Quitar clave de Pexels"]');
  await page.waitFor(bodyHas('Clave quitada'));

  await page.click('.nav-link', 'Memoria');
  await page.waitFor(hasButton('Lecciones'));
  await page.click('[role="tab"]', 'Lecciones');
  await page.waitFor(`document.querySelector('textarea[aria-label="Lecciones"]')?.disabled === false`);
  await page.type('textarea[aria-label="Lecciones"]', 'Prueba los formularios vacíos antes de entregar');
  await page.click('.btn-primary', 'Guardar lecciones');
  await page.waitFor(bodyHas('Lecciones guardadas'));
  assert.deepEqual(await page.eval(A11Y_AUDIT), []);
  await settle();
  await page.screenshot(path.join(SHOTS, '34-lecciones.png'));
});

/** Auditoría de accesibilidad (Fase 16): todo control visible tiene nombre, un solo h1 por página e idioma español. */
const A11Y_AUDIT = `(() => {
  const issues = [];
  const named = (el) => {
    if (el.getAttribute('aria-label')?.trim()) return true;
    const by = el.getAttribute('aria-labelledby');
    if (by && by.split(' ').some((id) => document.getElementById(id)?.textContent.trim())) return true;
    if (el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]')) return true;
    if (el.closest('label') || el.title?.trim()) return true;
    if ((el.tagName === 'BUTTON' || el.tagName === 'A') && el.textContent.trim()) return true;
    return el.tagName === 'IMG' && el.hasAttribute('alt');
  };
  for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, img')) {
    if (el.closest('[aria-hidden="true"]') || (el.tagName !== 'IMG' && el.getClientRects().length === 0)) continue;
    if (!named(el)) issues.push(el.outerHTML.slice(0, 140));
  }
  const h1 = document.querySelectorAll('h1').length;
  if (h1 !== 1) issues.push('h1 en la página: ' + h1);
  if (document.documentElement.lang !== 'es') issues.push('idioma: ' + document.documentElement.lang);
  return issues;
})()`;

test('accesibilidad: controles con nombre, un título por página e idioma en todas las secciones', { skip }, async () => {
  const problems: Record<string, string[]> = {};
  for (const section of EXPECTED_NAV) {
    await page.click('.nav-link', section);
    await page.waitFor(`document.querySelector('h1')?.textContent.length > 0`);
    await settle();
    await settle();
    const issues = await page.eval<string[]>(A11Y_AUDIT);
    if (issues.length) problems[section] = issues;
  }
  assert.deepEqual(problems, {});
});

test('sin errores de consola ni violaciones de seguridad (CSP)', { skip }, () => {
  // Esperados: 401 (sin sesión), 400 (secreto rechazado a propósito) y 409 (contacto sin consentimiento, bloqueado a propósito).
  const relevant = page.errors.filter((e) => !/status of 40[019]|Unauthorized|Bad Request|Conflict/.test(e));
  assert.deepEqual(relevant, []);
});

test('nunca pantalla vacía: si falta el archivo de una sección, se recarga una vez y luego explica el error', { skip }, async () => {
  // Caso real: la interfaz se recompiló con la ventana abierta y el archivo de la sección cambió de nombre.
  const assets = path.join(ROOT_DIR, 'dist', 'web', 'assets');
  const chunk = fs.readdirSync(assets).find((f) => /^Memory-.*\.js$/.test(f))!;
  const hidden = path.join(assets, `${chunk}.oculto`);
  await page.click('.nav-link', 'Inicio');
  await page.waitFor(`location.pathname === '/'`);
  await page.setCacheDisabled(true); // como si la sección nunca se hubiera descargado
  await page.reload(); // olvida los módulos ya cargados
  await page.waitFor(`document.querySelectorAll('.nav-link').length === 10`);
  fs.renameSync(path.join(assets, chunk), hidden);
  try {
    await page.click('.nav-link', 'Memoria');
    await page.waitFor(bodyHas('No se pudo mostrar esta sección'), 15_000);
    assert.ok(await page.eval<boolean>(`document.querySelectorAll('.nav-link').length === 10`), 'el menú sigue disponible');
  } finally {
    fs.renameSync(hidden, path.join(assets, chunk));
    await page.setCacheDisabled(false);
  }
  await page.click('button.btn-primary', 'Recargar');
  await page.waitFor(`document.querySelector('h1')?.textContent === 'Memoria'`, 15_000);
});

test('cerrar desde la interfaz detiene el servidor', { skip }, async () => {
  await page.click('.nav-link', 'Configuración');
  await page.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Cerrar')`);
  await page.click('button', 'Cerrar');
  await page.waitFor(bodyHas('SpookyWorkspace se cerró'));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(stoppedReason, 'cierre desde la interfaz');
});
