import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../app/core/db/database.ts';
import { migrate } from '../app/core/db/migrations.ts';
import { TaskQueue } from '../app/core/queue/taskQueue.ts';
import { setSetting } from '../app/core/settings.ts';
import { createConversation, listMessages, postUserMessage } from '../app/workspace/conversations.ts';
import { createProject, updateProject } from '../app/workspace/projects.ts';
import { recentAgentRuns, ReplyWorker } from '../app/workspace/replies.ts';
import { addCommand, CommandRunner } from '../app/workspace/runner.ts';
import { latestTeam } from '../app/workspace/team.ts';

/**
 * Compara el equipo con una sola IA en la misma tarea, con IA reales (gasta cuota de tus planes).
 * Uso: node tools/compare-team.ts CARPETA_VACIA team|claude|codex|gemini [carrito|acceso]
 */
const [base, mode, name = 'carrito'] = process.argv.slice(2) as [string, 'team' | 'claude' | 'codex' | 'gemini', 'carrito' | 'acceso'];
if (!base || !['team', 'claude', 'codex', 'gemini'].includes(mode)) throw new Error('Uso: node tools/compare-team.ts CARPETA_VACIA team|claude|codex|gemini');

const CART = `Crea un módulo de carrito en carrito.js (CommonJS) para una tienda, con una función total(items, cupon):
- items es una lista de { precio, cantidad }. El precio está en céntimos enteros.
- El cupón "DIEZ" descuenta 10 % y redondea al céntimo; cualquier otro cupón no vacío lanza un Error.
- Una cantidad o un precio negativo, o que no sea entero, lanza un Error.
- Una lista vacía devuelve 0.
Agrega sus pruebas en carrito.test.js con node:test.`;

/** Comprobación propia, que ninguna IA ve. */
const CART_CHECK = `const { total } = require('./carrito.js'); const a = require('node:assert');
const casos = [() => a.equal(total([{precio:1050,cantidad:2}]), 2100), () => a.equal(total([]), 0), () => a.equal(total([{precio:1010,cantidad:1}],'DIEZ'), 909),
() => a.equal(total([{precio:100,cantidad:0}]), 0), () => a.throws(() => total([{precio:100,cantidad:1}],'OTRO')), () => a.throws(() => total([{precio:-1,cantidad:1}])),
() => a.throws(() => total([{precio:1,cantidad:1.5}])), () => a.throws(() => total([{precio:NaN,cantidad:1}])), () => a.equal(total([{precio:100,cantidad:1}],''), 100)];
let ok = 0; for (const c of casos) { try { c(); ok++; } catch (e) { console.log(String(e.message).split('\\n')[0]); } } console.log(ok + '/' + casos.length);`;

const ACCESS = `Crea acceso.js (CommonJS) con una función crearAcceso(ahora = Date.now) que devuelve { registrar(correo, clave), entrar(correo, clave), exportar() }, todas síncronas:
- registrar guarda la cuenta. El correo se compara sin espacios alrededor ni mayúsculas. Lanza un Error si la clave tiene menos de 8 caracteres o el correo ya existe.
- La clave se guarda con scrypt y una sal aleatoria por cuenta, nunca en claro.
- entrar devuelve true o false. Si el correo no existe, devuelve false.
- Tras 5 intentos fallidos seguidos, la cuenta se bloquea 15 minutos: entrar devuelve false aunque la clave sea correcta. Un acceso correcto reinicia la cuenta de fallos.
- exportar devuelve un texto JSON con las cuentas guardadas.
Agrega sus pruebas en acceso.test.js con node:test.`;

const ACCESS_CHECK = `const { crearAcceso } = require('./acceso.js'); const a = require('node:assert');
const nuevo = () => { const r = { t: 1e12 }; r.x = crearAcceso(() => r.t); r.x.registrar('Ana@Correo.com', 'clave-segura'); return r; };
const fallar = (r, n) => { for (let i = 0; i < n; i++) a.equal(r.x.entrar('ana@correo.com', 'mala-clave'), false); };
const ok1 = (r) => r.x.entrar('ana@correo.com', 'clave-segura');
const casos = [() => a.equal(ok1(nuevo()), true), () => a.equal(nuevo().x.entrar(' ANA@correo.com ', 'clave-segura'), true), () => a.equal(nuevo().x.entrar('nadie@correo.com', 'clave-segura'), false),
() => a.throws(() => nuevo().x.registrar(' ana@CORREO.com', 'otra-clave-1')), () => a.throws(() => nuevo().x.registrar('b@correo.com', '1234567')),
() => { const r = nuevo(); a.doesNotMatch(r.x.exportar(), /clave-segura/); a.match(JSON.stringify(JSON.parse(r.x.exportar())), /ana@correo/i); },
() => { const r = nuevo(); r.x.registrar('b@correo.com', 'clave-segura'); const h = r.x.exportar().match(/[0-9a-f]{40,}|[A-Za-z0-9+/_-]{40,}={0,2}/g) || []; a.ok(h.length >= 2); a.equal(new Set(h).size, h.length); },
() => { const r = nuevo(); fallar(r, 4); a.equal(ok1(r), true); fallar(r, 4); a.equal(ok1(r), true); },
() => { const r = nuevo(); fallar(r, 5); a.equal(ok1(r), false); r.t += 14 * 60000; a.equal(ok1(r), false); },
() => { const r = nuevo(); fallar(r, 5); r.t += 15 * 60000 + 1; a.equal(ok1(r), true); },
() => { const r = nuevo(); fallar(r, 5); r.t += 15 * 60000 + 1; fallar(r, 1); a.equal(ok1(r), true); }];
let ok = 0; for (const c of casos) { try { c(); ok++; } catch (e) { console.log(String(e.message).split('\\n')[0]); } } console.log(ok + '/' + casos.length);`;
const [TASK, HIDDEN] = name === 'acceso' ? [ACCESS, ACCESS_CHECK] : [CART, CART_CHECK];

const dir = path.join(path.resolve(base), `${name}-${mode}`);
fs.mkdirSync(dir, { recursive: true });
const db = openDatabase(path.join(dir, 'prueba.db'));
migrate(db);
setSetting(db, 'projects.defaultRoot', path.join(dir, 'proyectos'));
const project = createProject(db, { name: 'Tienda', kind: 'software', createFolder: true });
execFileSync('git', ['init', '-q'], { cwd: project.path! }); // aísla la prueba de las instrucciones de esta carpeta
updateProject(db, project.id, { supervisionMode: 'autonomous' });
addCommand(db, project.id, 'Pruebas', 'node --test');
const conv = createConversation(db, project.id);
const attachments = path.join(dir, 'attachments');
const commands = new CommandRunner(db);
const worker = new ReplyWorker(db, { attachmentsDir: attachments, commands });
const started = Date.now();
postUserMessage(db, conv.id, { content: TASK, agent: mode === 'team' ? 'auto' : mode }, attachments);
const queue = new TaskQueue(db);
while (queue.counts().pending && Date.now() - started < 8 * 60_000) await (worker.tick() ?? new Promise((r) => setTimeout(r, 1000)));

for (const m of listMessages(db, conv.id).slice(1)) console.log(`[${m.label ?? m.author}] ${m.status} | ${m.route ?? ''}\n${m.content.slice(0, 900)}\n`);
for (const r of recentAgentRuns(db).reverse()) console.log(`${r.agent} ${r.access} ${r.status} | ${r.input_tokens} entrada, ${r.output_tokens} salida | ${Math.round((r.duration_ms ?? 0) / 1000)} s`);
const team = latestTeam(db, conv.id);
if (team) console.log(`equipo: ${team.size}, ${team.status}, correcciones ${team.round}, pruebas ${team.testStatus}, revisión ${team.reviewResult}`);
let hidden: string;
try {
  hidden = execFileSync(process.execPath, ['-e', HIDDEN], { cwd: project.path!, encoding: 'utf8', timeout: 20_000 }).trim();
} catch (error) {
  hidden = `no se pudo comprobar: ${String(error).slice(0, 200)}`;
}
console.log(`comprobación propia: ${hidden}\ntotal: ${Math.round((Date.now() - started) / 1000)} s`);
await commands.dispose();
db.close();
