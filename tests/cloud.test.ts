import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { homeSummary } from '../app/core/home.ts';
import { setSetting } from '../app/core/settings.ts';
import { saveJob } from '../app/workspace/autonomy.ts';
import {
  checkCloudRun,
  CLOUD_RULES,
  cloudReadiness,
  launchCloudRun,
  listCloudRuns,
  markCloudReviewed,
  parseGithubRemote,
  parseLaunchOutput,
  parseLsRemote,
  quoteConsoleArg,
  type CloudDeps,
} from '../app/workspace/cloud.ts';
import { createProject } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);

/** Repositorio simulado: remoto en GitHub, rama main subida. Nunca se ejecuta nada real. */
function fakeDeps(state: { remote?: string; heads: Record<string, string>; local?: string; dirty?: number; launchOut?: string; launchCode?: number; codexList?: string }) {
  const calls: { file: string; args: string[]; cwd: string; window?: boolean }[] = [];
  const deps: CloudDeps = {
    binary: (a) => `C:\\fake\\${a}.exe`,
    openConsole: async (file, args, cwd) => {
      calls.push({ file, args, cwd, window: true });
      return { code: state.launchCode ?? 0, out: state.launchOut ?? '' };
    },
    exec: async (file, args, opts) => {
      calls.push({ file, args, cwd: opts.cwd });
      if (file === 'git') {
        const a = args.slice(2);
        if (a[0] === 'remote') return state.remote ? { code: 0, out: `${state.remote}\n` } : { code: 2, out: 'error: No such remote' };
        if (a[0] === 'rev-parse' && a[1] === '--abbrev-ref') return { code: 0, out: 'main\n' };
        if (a[0] === 'rev-parse') return { code: 0, out: `${state.local ?? state.heads['main'] ?? SHA_A}\n` };
        if (a[0] === 'ls-remote') return { code: 0, out: Object.entries(state.heads).map(([b, s]) => `${s}\trefs/heads/${b}`).join('\n') };
        if (a[0] === 'status') return { code: 0, out: Array.from({ length: state.dirty ?? 0 }, (_, i) => ` M f${i}.ts`).join('\n') };
      }
      if (args[0] === 'cloud' && args[1] === 'list') return { code: 0, out: state.codexList ?? '{"tasks":[]}' };
      return { code: state.launchCode ?? 0, out: state.launchOut ?? '' };
    },
  };
  return { deps, calls };
}

function setup(withGit = true) {
  const dir = makeTempDir('cloud');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Web clínica', kind: 'software', createFolder: true });
  if (withGit) fs.mkdirSync(path.join(project.path!, '.git'));
  const job = saveJob(db, { projectId: project.id, title: 'Pruebas', instructions: 'Ejecuta las pruebas y corrige fallos menores' });
  return { db, project, job };
}

test('interpreta remotos de GitHub, ramas remotas y la salida de los CLI', () => {
  assert.equal(parseGithubRemote('https://github.com/ana/web.git'), 'ana/web');
  assert.equal(parseGithubRemote('git@github.com:ana/web-clinica.git'), 'ana/web-clinica');
  assert.equal(parseGithubRemote('https://gitlab.com/ana/web.git'), null);
  assert.deepEqual(parseLsRemote(`${SHA_A}\trefs/heads/main\n${SHA_B}\trefs/heads/claude/arreglos`), { main: SHA_A, 'claude/arreglos': SHA_B });
  assert.deepEqual(parseLaunchOutput('claude', 'Sent to cloud session.\nSession ID: ses_123\nView: https://claude.ai/code/ses_123'), { sessionId: 'ses_123', url: 'https://claude.ai/code/ses_123' });
  assert.deepEqual(parseLaunchOutput('claude', '{"ok":true,"session_id":"s1","url":"https://claude.ai/code/s1"}'), { sessionId: 's1', url: 'https://claude.ai/code/s1' });
  assert.deepEqual(parseLaunchOutput('codex', 'Task created: https://chatgpt.com/codex/tasks/task_e_0123abcd4567'), { sessionId: 'task_e_0123abcd4567', url: 'https://chatgpt.com/codex/tasks/task_e_0123abcd4567' });
});

test('el objetivo viaja como un solo argumento seguro (sin comillas dobles ni saltos)', () => {
  assert.equal(quoteConsoleArg('Hola "mundo"\nlínea 2 \\'), `"Hola 'mundo' línea 2"`);
});

test('comprobación previa: exige Git, remoto en GitHub y la rama subida; avisa de cambios sin subir', async () => {
  const noGit = setup(false);
  let r = await cloudReadiness(noGit.db, noGit.project.id, 'claude', fakeDeps({ heads: {} }).deps);
  assert.equal(r.ok, false);
  assert.match(r.problems[0]!, /carpeta con Git/);
  noGit.db.close();

  const { db, project } = setup();
  r = await cloudReadiness(db, project.id, 'claude', fakeDeps({ heads: {} }).deps);
  assert.match(r.problems.join(' '), /remoto «origin» en GitHub/);
  r = await cloudReadiness(db, project.id, 'claude', fakeDeps({ remote: 'https://github.com/ana/web.git', heads: {} }).deps);
  assert.match(r.problems.join(' '), /no está en GitHub: súbela primero/);
  r = await cloudReadiness(db, project.id, 'claude', fakeDeps({ remote: 'https://github.com/ana/web.git', heads: { main: SHA_A }, local: SHA_B, dirty: 2 }).deps);
  assert.equal(r.ok, true);
  assert.equal(r.repo, 'ana/web');
  assert.equal(r.warnings.length, 2);
  setSetting(db, 'system.emergencyStop', true);
  r = await cloudReadiness(db, project.id, 'claude', fakeDeps({ remote: 'https://github.com/ana/web.git', heads: { main: SHA_A } }).deps);
  assert.equal(r.ok, false);
  db.close();
});

test('envío a Claude: CLI oficial en la carpeta del proyecto, con reglas fijas; el resultado llega como rama nueva', async () => {
  const { db, project, job } = setup();
  const state = { remote: 'git@github.com:ana/web.git', heads: { main: SHA_A } as Record<string, string>, launchOut: 'Session ID: ses_9\nView: https://claude.ai/code/ses_9' };
  const { deps, calls } = fakeDeps(state);
  const c = await launchCloudRun(db, { jobId: job.id, agent: 'claude' }, deps);
  assert.equal(c.status, 'sent');
  assert.equal(c.sessionUrl, 'https://claude.ai/code');
  const launch = calls.find((x) => x.file.endsWith('claude.exe'))!;
  assert.equal(launch.window, true, 'claude --cloud exige una terminal interactiva: ventana visible');
  assert.equal(launch.cwd, project.path);
  assert.equal(launch.args[0], '--cloud');
  assert.ok(launch.args[1]!.startsWith(CLOUD_RULES));
  assert.match(launch.args[1]!, /Nunca hagas merge/);
  assert.match(launch.args[1]!, /Ejecuta las pruebas/);
  assert.ok(!calls.some((x) => x.file === 'git' && ['push', 'commit', 'checkout', 'merge', 'fetch', 'pull'].includes(x.args[2]!)), 'nunca cambia el repositorio local');

  // Sin cambios en GitHub: sigue trabajando.
  assert.equal((await checkCloudRun(db, c.id, deps)).status, 'sent');
  assert.equal(homeSummary(db).attention.filter((a) => a.type === 'cloud_result').length, 0);
  // La nube sube una rama: resultado listo, con enlace para comparar en GitHub.
  state.heads = { main: SHA_A, 'claude/pruebas': SHA_C };
  const done = await checkCloudRun(db, c.id, deps);
  assert.equal(done.status, 'ready');
  assert.deepEqual(done.branches, [{ name: 'claude/pruebas', sha: SHA_C, url: 'https://github.com/ana/web/compare/main...claude%2Fpruebas' }]);
  const item = homeSummary(db).attention.find((a) => a.type === 'cloud_result');
  assert.match(item!.title, /Resultado en la nube: Pruebas/);
  assert.match(item!.detail!, /claude\/pruebas/);
  markCloudReviewed(db, c.id);
  assert.equal(homeSummary(db).attention.filter((a) => a.type === 'cloud_result').length, 0);
  assert.equal(listCloudRuns(db).length, 1);
  db.close();
});

test('envío a Codex: exige el entorno, sigue el estado de su tarea y registra los fallos de envío', async () => {
  const { db, job } = setup();
  const state = { remote: 'https://github.com/ana/web', heads: { main: SHA_A }, launchOut: 'https://chatgpt.com/codex/tasks/task_e_00ff00ff00', codexList: '' };
  const { deps, calls } = fakeDeps(state);
  await assert.rejects(launchCloudRun(db, { jobId: job.id, agent: 'codex' }, deps), /entorno/);
  await assert.rejects(launchCloudRun(db, { jobId: job.id, agent: 'codex', env: 'mal entorno; rm' }, deps), /no es válido/);
  const c = await launchCloudRun(db, { jobId: job.id, agent: 'codex', env: 'env_123' }, deps);
  const launch = calls.find((x) => x.args[0] === 'cloud' && x.args[1] === 'exec')!;
  assert.deepEqual(launch.args.slice(0, 6), ['cloud', 'exec', '--env', 'env_123', '--branch', 'main']);
  assert.equal(c.sessionId, 'task_e_00ff00ff00');
  state.codexList = JSON.stringify({ tasks: [{ id: 'task_e_00ff00ff00', status: 'error', url: 'https://chatgpt.com/codex/tasks/task_e_00ff00ff00' }] });
  assert.equal((await checkCloudRun(db, c.id, deps)).status, 'error');

  // Sin sesión: no se crea nada y se explica qué hacer.
  const bad = fakeDeps({ remote: 'https://github.com/ana/web', heads: { main: SHA_A }, launchCode: 1, launchOut: 'Error: not logged in' });
  const f = await launchCloudRun(db, { jobId: job.id, agent: 'claude' }, bad.deps);
  assert.equal(f.status, 'failed');
  assert.match(f.error!, /no tiene sesión iniciada/);

  const emptyCatalog = fakeDeps({
    remote: state.remote,
    heads: state.heads,
    launchCode: 1,
    launchOut: 'Error: no cloud environments are available for this workspace',
  });
  const unavailable = await launchCloudRun(db, { jobId: job.id, agent: 'codex', env: 'env_123' }, emptyCatalog.deps);
  assert.equal(unavailable.status, 'failed');
  assert.equal(unavailable.sessionId, null);
  assert.match(unavailable.error!, /CLI de Codex no ve entornos.*chatgpt\.com\/codex/);

  const removedCommand = fakeDeps({
    remote: state.remote,
    heads: state.heads,
    launchCode: 1,
    launchOut: "error: unrecognized subcommand 'cloud'",
  });
  const unsupported = await launchCloudRun(db, { jobId: job.id, agent: 'codex', env: 'env_123' }, removedCommand.deps);
  assert.equal(unsupported.status, 'failed');
  assert.equal(unsupported.sessionId, null);
  assert.match(unsupported.error!, /no incluye el comando de envío.*chatgpt\.com\/codex/);
  db.close();
});
