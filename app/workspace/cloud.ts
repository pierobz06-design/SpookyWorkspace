import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { findBinary } from '../core/ai/agents.ts';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import { getJob } from './autonomy.ts';
import { getProject, ProjectError } from './projects.ts';

/**
 * Trabajo en la nube con la PC apagada (Fase 15, Paso 1; §51).
 * Usa SOLO los agentes en la nube oficiales de cada proveedor, lanzados con su CLI oficial y la
 * sesión que el propio usuario inició (§8): `claude --cloud` y `codex cloud exec`. No hay servidor
 * propio ni API de pago. El proveedor trabaja sobre la rama ya subida a GitHub; el resultado queda
 * como una rama nueva (o una tarea con cambios en Codex) que el usuario revisa: la app nunca hace
 * merge, no abre PR y no sube código por su cuenta (decisión humana).
 */

export type CloudAgent = 'claude' | 'codex';
export const CLOUD_AGENTS: readonly CloudAgent[] = ['claude', 'codex'];

export interface CmdResult {
  code: number | null;
  out: string;
}
/** Ejecutor de comandos inyectable: en las pruebas nunca se llama a los programas reales. */
export type CloudExec = (file: string, args: string[], opts: { cwd: string; timeout: number }) => Promise<CmdResult>;

export const realExec: CloudExec = (file, args, opts) =>
  new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      {
        cwd: opts.cwd,
        timeout: opts.timeout,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        // Nunca pedir credenciales en pantalla: si Git no tiene acceso, falla y se explica.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', NO_COLOR: '1', FORCE_COLOR: '0' },
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof (error as NodeJS.ErrnoException).code === 'number' ? Number((error as NodeJS.ErrnoException).code) : 1) : 0;
        resolve({ code, out: `${stdout ?? ''}\n${stderr ?? ''}` });
      },
    );
    child.stdin?.end();
  });

/** Una línea, sin comillas dobles ni barras finales: argumento seguro para la línea de comandos de Windows. */
export function quoteConsoleArg(text: string): string {
  return `"${text.replace(/\s+/g, ' ').replace(/"/g, "'").replace(/\\+$/, '').trim()}"`;
}

/**
 * Abre el CLI oficial en una ventana de consola visible (`claude --cloud` exige una terminal
 * interactiva: lo comprobó la prueba real del 2026-12-05). Los datos viajan por variables de entorno,
 * nunca dentro del texto del script, para que el objetivo no pueda inyectar órdenes.
 */
export const realOpenConsole = (file: string, args: string[], cwd: string): Promise<CmdResult> =>
  new Promise((resolve) => {
    const script = 'Start-Process -FilePath $env:SW_CLOUD_FILE -ArgumentList $env:SW_CLOUD_ARGS -WorkingDirectory $env:SW_CLOUD_CWD';
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true,
      env: { ...process.env, SW_CLOUD_FILE: file, SW_CLOUD_ARGS: args.map((a) => (a.startsWith('--') ? a : quoteConsoleArg(a))).join(' '), SW_CLOUD_CWD: cwd },
    });
    let out = '';
    child.stderr.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.on('error', (e) => resolve({ code: 1, out: e.message }));
    child.on('close', (code) => resolve({ code, out }));
  });

export interface CloudDeps {
  exec: CloudExec;
  /** Abre un CLI en una ventana de consola visible (Claude en la nube). */
  openConsole: (file: string, args: string[], cwd: string) => Promise<CmdResult>;
  /** Ruta del CLI oficial (inyectable en pruebas). */
  binary: (agent: CloudAgent) => string | null;
}
export const defaultCloudDeps: CloudDeps = { exec: realExec, openConsole: realOpenConsole, binary: (a) => findBinary(a) };
/** En pruebas sin simulación explícita: nunca se ejecuta nada real. */
const notInTests = async (): Promise<CmdResult> => ({ code: 1, out: 'no disponible en pruebas' });
export const testCloudDeps: CloudDeps = { exec: notInTests, openConsole: notInTests, binary: () => null };

// ---------- Utilidades de Git (solo lectura) ----------

/** https://github.com/dueño/repo(.git) o git@github.com:dueño/repo.git → «dueño/repo». */
export function parseGithubRemote(url: string): string | null {
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Salida de `git ls-remote --heads` → { rama: sha }. */
export function parseLsRemote(out: string): Record<string, string> {
  const heads: Record<string, string> = {};
  for (const line of out.split(/\r?\n/)) {
    const m = /^([0-9a-f]{40})\s+refs\/heads\/(.+)$/.exec(line.trim());
    if (m) heads[m[2]!] = m[1]!;
  }
  return heads;
}

async function git(deps: CloudDeps, cwd: string, args: string[], timeout = 20_000): Promise<CmdResult> {
  return deps.exec('git', ['-c', 'core.quotepath=false', ...args], { cwd, timeout });
}

export interface CloudReadiness {
  ok: boolean;
  /** Lo que impide enviar (hay que resolverlo antes). */
  problems: string[];
  /** Avisos que no impiden enviar. */
  warnings: string[];
  repo: string | null;
  branch: string | null;
}

/**
 * Comprueba, sin cambiar nada, que el proyecto puede trabajarse en la nube: carpeta con Git, remoto
 * en GitHub y la rama actual subida. Lo que no está en GitHub no llega a la nube.
 */
export async function cloudReadiness(db: Db, projectId: string, agent: CloudAgent, deps: CloudDeps = defaultCloudDeps): Promise<CloudReadiness & { heads: Record<string, string> }> {
  const project = getProject(db, projectId);
  const r: CloudReadiness & { heads: Record<string, string> } = { ok: false, problems: [], warnings: [], repo: null, branch: null, heads: {} };
  if (!deps.binary(agent)) r.problems.push(agent === 'claude' ? 'Claude Code no está instalado.' : 'Codex CLI no está instalado.');
  if (!project.path || !fs.existsSync(path.join(project.path, '.git'))) {
    r.problems.push('El proyecto necesita una carpeta con Git (repositorio) para trabajar en la nube.');
    return r;
  }
  const cwd = project.path;
  const remote = await git(deps, cwd, ['remote', 'get-url', 'origin']);
  r.repo = remote.code === 0 ? parseGithubRemote(remote.out.split(/\r?\n/)[0] ?? '') : null;
  if (!r.repo) {
    r.problems.push('El repositorio no tiene un remoto «origin» en GitHub. Crea un repositorio privado en GitHub y conéctalo (te puedo guiar).');
    return r;
  }
  const head = await git(deps, cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  r.branch = head.code === 0 ? (head.out.split(/\r?\n/)[0]?.trim() ?? null) : null;
  if (!r.branch || r.branch === 'HEAD') {
    r.problems.push('No hay una rama activa (el repositorio no tiene commits o está en un commit suelto).');
    return r;
  }
  const ls = await git(deps, cwd, ['ls-remote', '--heads', 'origin'], 45_000);
  if (ls.code !== 0) {
    r.problems.push('No se pudo consultar GitHub (sin conexión o sin acceso al repositorio con tu cuenta de Git).');
    return r;
  }
  r.heads = parseLsRemote(ls.out);
  const remoteSha = r.heads[r.branch];
  if (!remoteSha) r.problems.push(`La rama «${r.branch}» no está en GitHub: súbela primero (push). La nube solo ve lo que está en GitHub.`);
  else {
    const local = await git(deps, cwd, ['rev-parse', 'HEAD']);
    if (local.code === 0 && local.out.trim().split(/\r?\n/)[0] !== remoteSha) r.warnings.push(`Tu rama «${r.branch}» local no coincide con GitHub: la nube trabajará con la versión de GitHub.`);
  }
  const status = await git(deps, cwd, ['status', '--porcelain']);
  const pending = status.out.split(/\r?\n/).filter((l) => l.trim()).length;
  if (pending) r.warnings.push(`Hay ${pending} ${pending === 1 ? 'cambio sin confirmar' : 'cambios sin confirmar'} en tu PC: no llegarán a la nube.`);
  if (getSetting(db, 'system.emergencyStop')) r.problems.push('La parada de emergencia está activa.');
  r.ok = r.problems.length === 0;
  return r;
}

// ---------- Lanzamiento ----------

export const CLOUD_RULES = [
  '[Trabajo en la nube mientras el usuario no está: su PC puede estar apagada.]',
  'Trabaja SOLO en una rama nueva con un nombre descriptivo y súbela al terminar. Nunca hagas merge ni subas cambios a la rama principal; no abras pull requests salvo que el objetivo lo pida.',
  'No publiques, despliegues, pagues, envíes mensajes ni borres nada fuera del repositorio. No pongas secretos en el código. Si algo requiere una decisión del usuario o tiene riesgo, detente y explícalo.',
  'Al final, resume en 3–5 viñetas: qué hiciste, cómo lo verificaste (pruebas), problemas y decisiones pendientes.',
].join('\n');

/** Extrae el identificador y el enlace de la sesión de lo que imprime el CLI. */
export function parseLaunchOutput(agent: CloudAgent, out: string): { sessionId: string | null; url: string | null } {
  if (agent === 'claude') {
    try {
      const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)) as { session_id?: string; url?: string };
      if (j.session_id || j.url) return { sessionId: j.session_id ?? null, url: j.url ?? null };
    } catch {
      /* texto */
    }
    const url = /https:\/\/claude\.ai\/code\/[^\s"'<>)]+/.exec(out)?.[0] ?? null;
    const id = /Session ID:\s*(\S+)/i.exec(out)?.[1] ?? /\/code\/([\w-]+)/.exec(url ?? '')?.[1] ?? null;
    return { sessionId: id, url };
  }
  const url = /https:\/\/[^\s"'<>)]*\/codex\/tasks\/[^\s"'<>)]+/.exec(out)?.[0] ?? null;
  const id = /\b(task_[a-z]_[0-9a-f]{8,})\b/i.exec(out)?.[1] ?? null;
  return { sessionId: id, url };
}

/** Lista de sesiones en la nube de Claude Code (el CLI interactivo no devuelve el enlace a la app). */
export const CLAUDE_SESSIONS_URL = 'https://claude.ai/code';

export function launchArgs(agent: CloudAgent, prompt: string, opts: { env?: string; branch: string }): string[] {
  if (agent === 'claude') return ['--cloud', prompt];
  return ['cloud', 'exec', '--env', opts.env!, '--branch', opts.branch, prompt];
}

export interface CloudRun {
  id: string;
  jobId: string | null;
  projectId: string;
  projectName: string;
  title: string;
  agent: CloudAgent;
  envId: string | null;
  repo: string;
  baseBranch: string;
  status: 'sent' | 'ready' | 'error' | 'failed';
  remoteStatus: string;
  sessionId: string | null;
  sessionUrl: string | null;
  branches: { name: string; sha: string; url: string }[];
  error: string | null;
  reviewedAt: string | null;
  checkedAt: string | null;
  createdAt: string;
}

interface CloudRow {
  id: string;
  job_id: string | null;
  project_id: string;
  project_name: string;
  title: string;
  agent: CloudAgent;
  env_id: string | null;
  repo: string;
  base_branch: string;
  status: CloudRun['status'];
  remote_status: string;
  session_id: string | null;
  session_url: string | null;
  snapshot: string;
  branches: string;
  error: string | null;
  reviewed_at: string | null;
  checked_at: string | null;
  created_at: string;
}

const toRun = (r: CloudRow): CloudRun => ({
  id: r.id,
  jobId: r.job_id,
  projectId: r.project_id,
  projectName: r.project_name,
  title: r.title,
  agent: r.agent,
  envId: r.env_id,
  repo: r.repo,
  baseBranch: r.base_branch,
  status: r.status,
  remoteStatus: r.remote_status,
  sessionId: r.session_id,
  sessionUrl: r.session_url,
  branches: JSON.parse(r.branches) as CloudRun['branches'],
  error: r.error,
  reviewedAt: r.reviewed_at,
  checkedAt: r.checked_at,
  createdAt: r.created_at,
});

const SELECT = 'SELECT c.*, p.name AS project_name FROM cloud_runs c JOIN projects p ON p.id = c.project_id';

export function getCloudRun(db: Db, id: string): CloudRun {
  const r = getRow<CloudRow>(db, `${SELECT} WHERE c.id = ?`, id);
  if (!r) throw new ProjectError(404, 'El envío a la nube no existe.');
  return toRun(r);
}

/** Envíos sin revisar de los últimos 7 días y los 20 más recientes, para el informe. */
export function listCloudRuns(db: Db, opts: { unreviewedOnly?: boolean } = {}): CloudRun[] {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const where = opts.unreviewedOnly ? 'WHERE c.reviewed_at IS NULL AND c.created_at >= ?' : 'WHERE c.created_at >= ?';
  return getRows<CloudRow>(db, `${SELECT} ${where} ORDER BY c.created_at DESC LIMIT 20`, since).map(toRun);
}

/**
 * Envía un objetivo nocturno a la nube del proveedor. Es una acción del usuario (el código ya está en
 * GitHub y el proveedor lo clona); la app solo lanza el CLI oficial y guarda el enlace a la sesión.
 */
export async function launchCloudRun(db: Db, input: { jobId: string; agent: CloudAgent; env?: string }, deps: CloudDeps = defaultCloudDeps): Promise<CloudRun> {
  const job = getJob(db, input.jobId);
  if (!CLOUD_AGENTS.includes(input.agent)) throw new ProjectError(400, 'Solo Claude y Codex tienen agentes oficiales en la nube.');
  const env = input.env?.trim();
  if (input.agent === 'codex' && !env) throw new ProjectError(400, 'Codex necesita el identificador de su entorno en la nube (Codex → Configuración → Entornos).');
  if (env && !/^[\w.:-]{3,120}$/.test(env)) throw new ProjectError(400, 'El identificador del entorno de Codex no es válido.');
  const ready = await cloudReadiness(db, job.projectId, input.agent, deps);
  if (!ready.ok) throw new ProjectError(409, ready.problems.join(' '));
  const project = getProject(db, job.projectId);
  const bin = deps.binary(input.agent)!;
  const prompt = `${CLOUD_RULES}\n\nObjetivo: ${job.instructions}`;
  const args = launchArgs(input.agent, prompt, { ...(env ? { env } : {}), branch: ready.branch! });
  // Claude: ventana visible (exige terminal interactiva); la sesión se ve en claude.ai/code. Codex: sin ventana.
  const result = input.agent === 'claude' ? await deps.openConsole(bin, args, project.path!) : await deps.exec(bin, args, { cwd: project.path!, timeout: 120_000 });
  const parsed = input.agent === 'claude' ? { sessionId: null, url: result.code === 0 ? CLAUDE_SESSIONS_URL : null } : parseLaunchOutput(input.agent, result.out);
  const launched = Boolean(parsed.sessionId || parsed.url) || result.code === 0;
  const now = new Date().toISOString();
  const id = randomUUID();
  const error = launched ? null : friendlyLaunchError(input.agent, result.out);
  run(
    db,
    `INSERT INTO cloud_runs (id, job_id, project_id, title, agent, env_id, repo, base_branch, status, session_id, session_url, snapshot, error, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    job.id,
    job.projectId,
    job.title,
    input.agent,
    env ?? null,
    ready.repo!,
    ready.branch!,
    launched ? 'sent' : 'failed',
    parsed.sessionId,
    parsed.url,
    JSON.stringify(ready.heads),
    error,
    now,
  );
  if (launched && input.agent === 'claude') run(db, 'UPDATE cloud_runs SET remote_status = ? WHERE id = ?', 'Abierta en una ventana de consola: la sesión sigue en claude.ai/code', id);
  audit(db, { actor: 'usuario', action: 'cloud.launch', target: id, outcome: launched ? 'ok' : 'error', details: { job: job.id, agent: input.agent, repo: ready.repo, branch: ready.branch } });
  return getCloudRun(db, id);
}

function friendlyLaunchError(agent: CloudAgent, out: string): string {
  const text = out.replace(/\s+/g, ' ').trim();
  if (/not logged in|log ?in|sign in|unauthori[sz]ed|401/i.test(text)) return `${agent === 'claude' ? 'Claude' : 'Codex'} no tiene sesión iniciada: inicia sesión desde su extensión y vuelve a intentarlo.`;
  if (/github/i.test(text) && /(connect|install|app|access)/i.test(text)) return 'El proveedor no tiene acceso a tu repositorio de GitHub: conecta GitHub en su web (Claude: claude.ai/code; Codex: chatgpt.com/codex) y vuelve a intentarlo.';
  if (agent === 'codex' && /unrecognized subcommand ['"`]cloud['"`]/i.test(text)) return 'Esta versión del CLI de Codex ya no incluye el comando de envío que usa SpookyWorkspace. Inicia la tarea desde la app de Codex o en chatgpt.com/codex.';
  if (agent === 'codex' && /no cloud environments are available for this workspace/i.test(text)) return 'El CLI de Codex no ve entornos en este espacio de trabajo. Si tu entorno ya está publicado, inicia la tarea desde la app de Codex o en chatgpt.com/codex.';
  if (/environment/i.test(text) && agent === 'codex') return 'Codex no reconoce ese entorno: revisa su identificador en Codex → Configuración → Entornos.';
  return `No se pudo crear la sesión en la nube.${text ? ` Detalle: ${text.slice(0, 300)}` : ''}`;
}

// ---------- Comprobación de resultados ----------

/** Estado de una tarea de Codex en la nube (`codex cloud list --json`). */
export function parseCodexList(out: string, taskId: string): { status: string; url: string | null } | null {
  try {
    const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)) as { tasks?: { id?: string; status?: string; url?: string }[] };
    const t = j.tasks?.find((x) => x.id === taskId);
    return t ? { status: String(t.status ?? ''), url: t.url ?? null } : null;
  } catch {
    return null;
  }
}

/**
 * Busca resultados: ramas nuevas o cambiadas en GitHub desde el envío y, en Codex, el estado de su
 * tarea. Solo lee; nunca descarga ni aplica cambios en la carpeta del usuario.
 */
export async function checkCloudRun(db: Db, id: string, deps: CloudDeps = defaultCloudDeps): Promise<CloudRun> {
  const c = getCloudRun(db, id);
  if (c.status === 'failed') return c;
  const project = getProject(db, c.projectId);
  if (!project.path || !fs.existsSync(project.path)) return c;
  const row = getRow<{ snapshot: string }>(db, 'SELECT snapshot FROM cloud_runs WHERE id = ?', id)!;
  const before = JSON.parse(row.snapshot) as Record<string, string>;
  let branches = c.branches;
  const ls = await git(deps, project.path, ['ls-remote', '--heads', 'origin'], 45_000);
  if (ls.code === 0) {
    const now = parseLsRemote(ls.out);
    branches = Object.entries(now)
      .filter(([name, sha]) => before[name] !== sha)
      .map(([name, sha]) => ({ name, sha, url: `https://github.com/${c.repo}/compare/${encodeURIComponent(c.baseBranch)}...${encodeURIComponent(name)}` }));
  }
  let remoteStatus = c.remoteStatus;
  let sessionUrl = c.sessionUrl;
  if (c.agent === 'codex' && c.sessionId) {
    const bin = deps.binary('codex');
    if (bin) {
      const list = await deps.exec(bin, ['cloud', 'list', '--json', ...(c.envId ? ['--env', c.envId] : [])], { cwd: project.path, timeout: 60_000 });
      const t = list.code === 0 ? parseCodexList(list.out, c.sessionId) : null;
      if (t) {
        remoteStatus = t.status;
        sessionUrl = t.url ?? sessionUrl;
      }
    }
  }
  const status: CloudRun['status'] = /error|fail/i.test(remoteStatus) ? 'error' : branches.length || /ready|complete|applied|done/i.test(remoteStatus) ? 'ready' : 'sent';
  run(db, 'UPDATE cloud_runs SET branches = ?, remote_status = ?, session_url = ?, status = ?, checked_at = ? WHERE id = ?', JSON.stringify(branches), remoteStatus, sessionUrl, status, new Date().toISOString(), id);
  if (status !== c.status) audit(db, { actor: 'sistema', action: 'cloud.result', target: id, outcome: status === 'error' ? 'error' : 'ok', details: { status, branches: branches.map((b) => b.name) } });
  return getCloudRun(db, id);
}

/** Revisa los envíos aún sin resultado (máx. 3 días). Lo llama el servidor cada 15 minutos. */
export async function checkPendingCloudRuns(db: Db, deps: CloudDeps = defaultCloudDeps): Promise<number> {
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const ids = getRows<{ id: string }>(db, "SELECT id FROM cloud_runs WHERE status = 'sent' AND reviewed_at IS NULL AND created_at >= ?", since);
  for (const { id } of ids) await checkCloudRun(db, id, deps).catch(() => undefined);
  return ids.length;
}

/** El usuario ya revisó el resultado (lo integró o lo descartó en GitHub): sale del informe. */
export function markCloudReviewed(db: Db, id: string): CloudRun {
  getCloudRun(db, id);
  run(db, 'UPDATE cloud_runs SET reviewed_at = ? WHERE id = ?', new Date().toISOString(), id);
  audit(db, { actor: 'usuario', action: 'cloud.reviewed', target: id, outcome: 'ok' });
  return getCloudRun(db, id);
}
