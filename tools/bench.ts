/**
 * Banco de rendimiento reproducible (§28: "mide rendimiento real en mi PC").
 * Arranca un servidor en un entorno de pruebas temporal, crea un proyecto sintético y mide
 * arranque, memoria, latencia de la API, indexación y búsqueda. No usa IA ni datos reales.
 * Uso: node tools/bench.ts   (imprime una tabla en Markdown)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, ROOT_DIR } from '../app/core/config.ts';
import { setSetting } from '../app/core/settings.ts';
import { TOKEN_HEADER } from '../app/server/app.ts';
import { startServer } from '../app/server/start.ts';
import { createConversation, postUserMessage } from '../app/workspace/conversations.ts';
import { createProject } from '../app/workspace/projects.ts';
import { indexProject, indexProjectAsync, repoMap, searchCode } from '../app/workspace/repoIndex.ts';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const base = path.join(ROOT_DIR, 'tmp', `bench-${process.pid}`);
fs.rmSync(base, { recursive: true, force: true });
const config = loadConfig({ argv: ['--env=test'], env: {}, baseDir: base });
const rows: [string, string][] = [];
const ms = (t: number) => `${(performance.now() - t).toFixed(1)} ms`;

const t0 = performance.now();
const server = await startServer(config);
rows.push(['Arranque del servidor (base nueva, migraciones incluidas)', ms(t0)]);
rows.push(['Memoria del servidor en reposo (RSS)', `${Math.round(process.memoryUsage().rss / 1048576)} MB`]);

const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;
const get = async (p: string) => {
  const t = performance.now();
  const r = await fetch(url(p), { headers: { [TOKEN_HEADER]: server.token } });
  await r.arrayBuffer();
  return performance.now() - t;
};
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const measure = async (label: string, p: string, n = 30) => {
  await get(p);
  const xs: number[] = [];
  for (let i = 0; i < n; i++) xs.push(await get(p));
  rows.push([`${label} (mediana de ${n})`, `${median(xs).toFixed(2)} ms`]);
};

// Proyecto sintético: 1500 archivos de código en 30 carpetas.
setSetting(server.db, 'projects.defaultRoot', path.join(base, 'Proyectos'));
const project = createProject(server.db, { name: 'Banco', kind: 'software', createFolder: true });
for (let d = 0; d < 30; d++) {
  fs.mkdirSync(path.join(project.path!, `modulo${d}`), { recursive: true });
  for (let f = 0; f < 50; f++) {
    const body = Array.from({ length: 40 }, (_, i) => `export function funcion${d}_${f}_${i}(valor: number) { return valor * ${i}; }`).join('\n');
    fs.writeFileSync(path.join(project.path!, `modulo${d}`, `archivo${f}.ts`), `import { util } from '../util';\nexport class Clase${d}_${f} {}\n${body}\n`);
  }
}
let t = performance.now();
const loop = monitorEventLoopDelay({ resolution: 10 });
loop.enable();
const full = await indexProjectAsync(server.db, project);
loop.disable();
rows.push([`Indexación completa en segundo plano (${full.files} archivos, ${(full.files * 40).toLocaleString('es-PE')} funciones)`, ms(t)]);
rows.push(['Bloqueo máximo del servidor durante esa indexación', `${(loop.max / 1e6).toFixed(0)} ms`]);
t = performance.now();
indexProject(server.db, project);
rows.push(['Reindexación sin cambios (incremental)', ms(t)]);
fs.appendFileSync(path.join(project.path!, 'modulo3', 'archivo7.ts'), '\nexport function nuevaFuncion() {}\n');
t = performance.now();
indexProject(server.db, project, ['modulo3/archivo7.ts']);
rows.push(['Actualización de 1 archivo cambiado (vigilante)', ms(t)]);
t = performance.now();
const hits = searchCode(server.db, project.id, 'funcion17_25_3');
rows.push([`Búsqueda en el código (${hits.length} resultado)`, ms(t)]);
t = performance.now();
const map = repoMap(server.db, project.id)!;
rows.push([`Mapa del proyecto para la IA (${map.length} caracteres)`, ms(t)]);

const conv = createConversation(server.db, project.id);
for (let i = 0; i < 200; i++) postUserMessage(server.db, conv.id, { content: `Mensaje de prueba ${i}`, agent: 'claude' }, path.join(config.dataDir, 'attachments'));
await measure('API Inicio /api/home', '/api/home');
await measure('API lista de proyectos', '/api/projects');
await measure('API archivos de una carpeta (50 archivos)', `/api/projects/${project.id}/files?path=modulo1`);
await measure('API mensajes de una conversación (200)', `/api/conversations/${conv.id}/messages`);
await measure('API búsqueda en el código', `/api/projects/${project.id}/code-search?q=Clase12_30`);
await measure('API búsqueda global', '/api/search?q=prueba');
rows.push(['Memoria del servidor tras la carga (RSS)', `${Math.round(process.memoryUsage().rss / 1048576)} MB`]);

await server.stop();
fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

const cpu = os.cpus()[0]?.model.trim() ?? 'CPU';
console.log(`Equipo: ${cpu} · ${Math.round(os.totalmem() / 1073741824)} GB RAM · Node ${process.version} · ${new Date().toLocaleString('es-PE')}\n`);
console.log('| Medición | Resultado |\n|---|---|');
for (const [k, v] of rows) console.log(`| ${k} | ${v} |`);
