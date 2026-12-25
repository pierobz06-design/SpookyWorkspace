import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentId } from '../core/ai/agents.ts';
import type { Phase } from '../core/ai/prompt.ts';
import type { TeamRole } from '../core/ai/router.ts';
import type { Work, WorkSize } from '../core/ai/triage.ts';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import type { Project } from './projects.ts';
import { SECRET_NAMES, walk } from './repoIndex.ts';
import { listCommands, type CommandRunner } from './runner.ts';

/**
 * Trabajo en equipo de las IA (Fase 18): un encargo del chat pasa por plan, ejecución por pasos,
 * pruebas de la app, revisión de otra IA y, si hace falta, corrección. Cada etapa recibe solo lo
 * que necesita: quien ejecuta, el plan; quien revisa, los cambios exactos y las pruebas.
 */

export type TeamStatus = 'planning' | 'awaiting' | 'working' | 'reviewing' | 'fixing' | 'done' | 'stopped';
export type TestStatus = 'passed' | 'failed' | 'skipped';
export type ReviewResult = 'approved' | 'changes' | 'unclear' | 'skipped';

export const MAX_FIX_ROUNDS = 2;
const MAX_STEPS = 3;
const TEST_TIMEOUT_MS = 5 * 60_000;

export interface TeamRun {
  id: string;
  projectId: string;
  conversationId: string;
  messageId: string;
  kind: 'code' | 'text';
  size: WorkSize;
  sensitive: boolean;
  /** «web»: demo web para un cliente, con investigación, fotos, auditoría de seguridad y revisión. */
  profile: '' | 'web';
  status: TeamStatus;
  request: string;
  plan: string;
  planner: AgentId | null;
  /** IA que ya escribieron: ninguna de ellas puede revisar. */
  writers: AgentId[];
  steps: string[];
  step: number;
  round: number;
  feedback: string;
  testCommand: string | null;
  testScript: string | null;
  testStatus: TestStatus | null;
  testOutput: string;
  reviewResult: ReviewResult | null;
  note: string;
}

interface TeamRow {
  id: string;
  project_id: string;
  conversation_id: string;
  message_id: string;
  kind: TeamRun['kind'];
  size: WorkSize;
  sensitive: number;
  profile: TeamRun['profile'];
  status: TeamStatus;
  request: string;
  plan: string;
  planner: AgentId | null;
  writers: string;
  steps: string;
  step: number;
  round: number;
  feedback: string;
  test_command: string | null;
  test_script: string | null;
  test_status: TestStatus | null;
  test_output: string;
  review_result: ReviewResult | null;
  note: string;
}

const toTeam = (r: TeamRow): TeamRun => ({
  id: r.id,
  projectId: r.project_id,
  conversationId: r.conversation_id,
  messageId: r.message_id,
  kind: r.kind,
  size: r.size,
  sensitive: r.sensitive === 1,
  profile: r.profile,
  status: r.status,
  request: r.request,
  plan: r.plan,
  planner: r.planner,
  writers: JSON.parse(r.writers) as AgentId[],
  steps: JSON.parse(r.steps) as string[],
  step: r.step,
  round: r.round,
  feedback: r.feedback,
  testCommand: r.test_command,
  testScript: r.test_script,
  testStatus: r.test_status,
  testOutput: r.test_output,
  reviewResult: r.review_result,
  note: r.note,
});

export function getTeam(db: Db, id: string): TeamRun | null {
  const r = getRow<TeamRow>(db, 'SELECT * FROM team_runs WHERE id = ?', id);
  return r ? toTeam(r) : null;
}

export function createTeam(db: Db, input: { projectId: string; conversationId: string; messageId: string; taskId: string; request: string; work: Work; profile?: TeamRun['profile'] }): TeamRun {
  const id = randomUUID();
  const now = new Date().toISOString();
  run(
    db,
    `INSERT INTO team_runs (id, project_id, conversation_id, message_id, task_id, kind, size, sensitive, profile, status, request, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'planning', ?, ?, ?)`,
    id,
    input.projectId,
    input.conversationId,
    input.messageId,
    input.taskId,
    input.work.kind === 'code' ? 'code' : 'text',
    input.work.size,
    input.work.sensitive ? 1 : 0,
    input.profile ?? '',
    input.request,
    now,
    now,
  );
  return getTeam(db, id)!;
}

type Patch = Partial<Omit<TeamRun, 'id' | 'projectId' | 'conversationId' | 'messageId' | 'size' | 'sensitive' | 'profile'>> & { taskId?: string };
const COLUMNS: Record<keyof Patch, string> = {
  kind: 'kind',
  status: 'status',
  request: 'request',
  plan: 'plan',
  planner: 'planner',
  writers: 'writers',
  steps: 'steps',
  step: 'step',
  round: 'round',
  feedback: 'feedback',
  testCommand: 'test_command',
  testScript: 'test_script',
  testStatus: 'test_status',
  testOutput: 'test_output',
  reviewResult: 'review_result',
  note: 'note',
  taskId: 'task_id',
};

export function updateTeam(db: Db, id: string, patch: Patch): TeamRun {
  const entries = Object.entries(patch) as [keyof Patch, string | number | null | string[]][];
  run(
    db,
    `UPDATE team_runs SET ${entries.map(([k]) => `${COLUMNS[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
    ...entries.map(([, v]) => (Array.isArray(v) ? JSON.stringify(v) : v)),
    new Date().toISOString(),
    id,
  );
  return getTeam(db, id)!;
}

/** Último plan de la conversación que espera la decisión del usuario. */
export function awaitingTeam(db: Db, conversationId: string): TeamRun | null {
  const r = getRow<TeamRow>(db, 'SELECT * FROM team_runs WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', conversationId);
  return r?.status === 'awaiting' ? toTeam(r) : null;
}

/** Una sola IA por defecto: medido, el equipo completo gastaba el triple sin mejorar. Se reserva para lo crítico. */
const critical = (t: TeamRun): boolean => t.sensitive || t.profile === 'web';
export const needsPlan = (t: TeamRun): boolean => t.kind === 'code' && critical(t);
/** `always`: el usuario pidió revisión independiente en ese proyecto. */
export const needsReview = (t: TeamRun, always: boolean): boolean => always || critical(t);

export function roleFor(team: TeamRun, phase: Phase): TeamRole | null {
  if (phase === 'plan') return team.profile === 'web' ? 'plan_web' : 'plan';
  if (phase === 'review') return critical(team) || team.kind === 'text' ? 'review_strict' : 'review';
  // Los textos los redacta quien mejor investiga: decide la selección normal.
  return team.kind === 'text' ? null : 'execute';
}

/** Quien ya tiene el contexto sigue, salvo que el plan sea de otra IA. */
export function preferredAgent(team: TeamRun, phase: Phase): AgentId | null {
  if (phase === 'review') return null;
  if (phase === 'plan') return team.planner;
  return team.writers.at(-1) ?? (needsPlan(team) ? null : team.planner);
}

// ---------- Marcas que usan las IA ----------

export const STEPS_MARKER = '[[PASOS]]';

/** Separa los pasos del plan. Sin pasos reconocibles, el plan completo es un único paso. */
export function parsePlan(text: string): { plan: string; steps: string[] } {
  const at = text.lastIndexOf(STEPS_MARKER);
  if (at < 0) return { plan: text.trim(), steps: [] };
  const steps: string[] = [];
  for (const line of text.slice(at + STEPS_MARKER.length).split('\n')) {
    const m = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (m) steps.push(m[1]!.trim());
    else if (steps.length && line.trim()) steps[steps.length - 1] += `\n${line.trim()}`;
  }
  const plan = text.replace(STEPS_MARKER, 'Pasos:').trim();
  if (steps.length <= MAX_STEPS) return { plan, steps };
  return { plan, steps: [...steps.slice(0, MAX_STEPS - 1), steps.slice(MAX_STEPS - 1).join('\n')] };
}

export function parseVerdict(text: string): { text: string; result: ReviewResult } {
  const re = /\[\[\s*VEREDICTO:\s*(APROBADO|CORREGIR)\s*\]\]/gi;
  const found = [...text.matchAll(re)].map((m) => m[1]!.toUpperCase());
  const clean = text.replace(re, '').trim();
  if (!found.length) return { text: clean, result: 'unclear' };
  return { text: clean, result: found.includes('CORREGIR') ? 'changes' : 'approved' };
}

// ---------- Cambios exactos (copia previa y diferencias) ----------

const MAX_COPY_BYTES = 30 * 1024 * 1024;
const MAX_FILE_DIFF = 12_000;
const MAX_DIFF = 40_000;

interface Snapshot {
  [rel: string]: { size: number; mtimeMs: number; copied: boolean };
}

/** Copia el proyecto (sin dependencias ni secretos) antes del primer cambio. No repite si ya existe. */
export async function takeSnapshot(dir: string, root: string): Promise<void> {
  const manifest = path.join(dir, 'manifest.json');
  if (fs.existsSync(manifest)) return;
  const files: Snapshot = {};
  let budget = MAX_COPY_BYTES;
  await fs.promises.mkdir(path.join(dir, 'files'), { recursive: true });
  for (const f of walk(root)) {
    let copied = false;
    if (!SECRET_NAMES.test(f.rel) && f.size <= budget) {
      const target = path.join(dir, 'files', f.rel);
      try {
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.copyFile(f.full, target);
        budget -= f.size;
        copied = true;
      } catch {
        /* el archivo desapareció o está bloqueado */
      }
    }
    files[f.rel] = { size: f.size, mtimeMs: f.mtimeMs, copied };
  }
  await fs.promises.writeFile(manifest, JSON.stringify(files));
}

export function dropSnapshot(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
}

function diffFiles(before: string, after: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'color.ui=false', 'diff', '--no-index', '--no-ext-diff', '-U3', '--', before, after],
      { timeout: 10_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        // Git termina con código 1 cuando hay diferencias: no es un fallo.
        if (error && (error as { code?: unknown }).code !== 1) return resolve(null);
        const at = stdout.indexOf('\n@@');
        resolve(at >= 0 ? stdout.slice(at + 1) : '');
      },
    );
  });
}

const isBinary = (buf: Buffer) => buf.subarray(0, 8000).includes(0);

export interface Changes {
  files: { path: string; status: 'nuevo' | 'modificado' | 'eliminado' }[];
  diff: string;
}

/** Diferencias entre la copia previa y el estado actual del proyecto. */
export async function collectChanges(dir: string, root: string): Promise<Changes> {
  const file = path.join(dir, 'manifest.json');
  if (!fs.existsSync(file)) return { files: [], diff: '' };
  const before = JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot;
  const files: Changes['files'] = [];
  const parts: string[] = [];
  let total = 0;
  const add = (rel: string, status: Changes['files'][number]['status'], body: string) => {
    files.push({ path: rel, status });
    const clipped = body.length > MAX_FILE_DIFF ? `${body.slice(0, MAX_FILE_DIFF)}\n[recortado: abre el archivo para ver el resto]` : body;
    if (total + clipped.length > MAX_DIFF) parts.push(`### ${rel} (${status})\n[no incluido por tamaño: abre el archivo]`);
    else {
      total += clipped.length;
      parts.push(`### ${rel} (${status})\n${clipped}`);
    }
  };
  for (const f of walk(root)) {
    const prev = before[f.rel];
    delete before[f.rel];
    if (prev && prev.size === f.size && prev.mtimeMs === f.mtimeMs) continue;
    if (SECRET_NAMES.test(f.rel) || (prev && !prev.copied)) {
      add(f.rel, prev ? 'modificado' : 'nuevo', '[contenido no mostrado]');
      continue;
    }
    let now: Buffer;
    try {
      now = fs.readFileSync(f.full);
    } catch {
      continue;
    }
    if (!prev) {
      add(f.rel, 'nuevo', isBinary(now) ? '[archivo binario]' : now.toString('utf8').split(/\r?\n/).map((l) => `+${l}`).join('\n'));
      continue;
    }
    const old = path.join(dir, 'files', f.rel);
    if (fs.readFileSync(old).equals(now)) continue;
    add(f.rel, 'modificado', isBinary(now) ? '[archivo binario]' : ((await diffFiles(old, f.full)) ?? `Contenido actual completo:\n${now.toString('utf8')}`));
  }
  for (const rel of Object.keys(before)) if (!fs.existsSync(path.join(root, rel))) add(rel, 'eliminado', '[archivo eliminado]');
  return { files, diff: parts.join('\n\n') };
}

// ---------- Pruebas del proyecto (las ejecuta la app, sin IA) ----------

const TEST_NAME = /\b(tests?|pruebas?|check|verificar?)\b/i;

/** Scripts que `npm test` ejecutaría: si cambian durante el trabajo, no se ejecuta. */
function npmTestScript(root: string): string | null {
  try {
    const s = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8').replace(/^\ufeff/, '')) as { scripts?: Record<string, string> }).scripts ?? {};
    if (!s['test'] || /no test specified/i.test(s['test'])) return null;
    return JSON.stringify([s['pretest'] ?? '', s['test'], s['posttest'] ?? '']);
  } catch {
    return null;
  }
}

/**
 * Comando de pruebas: el que el usuario guardó en Ejecutar o, si aprobará el plan viéndolo, `npm test`.
 * Sin aprobación previa (modo Autónomo) solo se usan comandos guardados por el usuario.
 */
export function detectTests(db: Db, project: Project, approved: boolean): { command: string; script: string | null } | null {
  if (!project.path) return null;
  const saved = listCommands(db, project.id).find((c) => TEST_NAME.test(c.name) || TEST_NAME.test(c.command));
  if (saved) return { command: saved.command, script: /^npm (run )?t(est)?$/i.test(saved.command) ? npmTestScript(project.path) : null };
  const script = approved ? npmTestScript(project.path) : null;
  return script ? { command: 'npm test', script } : null;
}

export async function runTests(team: TeamRun, project: Project, commands: CommandRunner | undefined, signal: AbortSignal): Promise<{ status: TestStatus; output: string }> {
  if (!team.testCommand || !commands || !project.path) return { status: 'skipped', output: 'El proyecto no tiene un comando de pruebas.' };
  if (team.testScript && npmTestScript(project.path) !== team.testScript) {
    return { status: 'skipped', output: 'El script de pruebas de package.json cambió durante el trabajo: por seguridad no se ejecutó.' };
  }
  let id: string;
  try {
    id = commands.start(project.id, { name: 'Pruebas del equipo', command: team.testCommand }, 'sistema').id;
  } catch (error) {
    return { status: 'skipped', output: `No se pudieron ejecutar las pruebas: ${error instanceof Error ? error.message : String(error)}` };
  }
  const deadline = Date.now() + TEST_TIMEOUT_MS;
  while (commands.get(id).status === 'running') {
    if (signal.aborted || Date.now() > deadline) {
      await commands.stop(id);
      return { status: signal.aborted ? 'skipped' : 'failed', output: signal.aborted ? 'Pruebas detenidas.' : 'Las pruebas superaron 5 minutos y se detuvieron.' };
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  const done = commands.get(id);
  return { status: done.status === 'succeeded' ? 'passed' : done.status === 'stopped' ? 'skipped' : 'failed', output: done.output.slice(-6000) };
}

// ---------- Contexto mínimo de cada etapa ----------

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n[recortado]` : s);

/** `knowsPlan`: la IA propuso el plan y retoma su sesión; no hace falta repetirlo. */
export function teamContext(team: TeamRun, phase: Phase, options: { knowsPlan: boolean; changes?: Changes; answer?: string }): string {
  const request = `Petición del usuario:\n${clip(team.request, 6000)}`;
  if (phase === 'apply') {
    const parts = options.knowsPlan ? [] : [request, `Plan:\n${clip(team.plan, 12_000)}`];
    const total = team.steps.length;
    if (total > 1) parts.push(`Haz ahora SOLO el paso ${team.step + 1} de ${total}:\n${team.steps[team.step]}${team.step > 0 ? '\nLos pasos anteriores ya están hechos en los archivos.' : ''}`);
    else parts.push('Aplica ahora el plan completo.');
    return parts.join('\n\n');
  }
  if (phase === 'fix') {
    return [...(options.knowsPlan ? [] : [request]), `Problemas que debes corregir:\n${clip(team.feedback, 8000)}`].join('\n\n');
  }
  const parts = [request];
  if (team.kind === 'text') parts.push(`Texto por revisar:\n${clip(options.answer ?? '', 20_000)}`);
  else {
    if (team.plan) parts.push(`Plan acordado:\n${clip(team.plan, 4000)}`);
    const c = options.changes ?? { files: [], diff: '' };
    parts.push(`Archivos cambiados:\n${c.files.slice(0, 60).map((f) => `- ${f.path} (${f.status})`).join('\n')}`, `Cambios exactos:\n${c.diff}`);
    parts.push(`Pruebas automáticas: ${team.testStatus === 'passed' ? `correctas (${team.testCommand})` : 'no se ejecutaron'}.`);
  }
  if (team.round > 0) parts.push(`Es la revisión posterior a la corrección ${team.round}. Antes se pidió:\n${clip(team.feedback, 3000)}`);
  return parts.join('\n\n');
}

// ---------- Resumen para la interfaz ----------

export interface TeamMember {
  role: string;
  agent: AgentId;
  status: string;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number | null;
}

export interface TeamSummary {
  id: string;
  kind: TeamRun['kind'];
  profile: TeamRun['profile'];
  size: WorkSize;
  sensitive: boolean;
  status: TeamStatus;
  steps: number;
  step: number;
  round: number;
  testCommand: string | null;
  testStatus: TestStatus | null;
  reviewResult: ReviewResult | null;
  note: string;
  members: TeamMember[];
}

export function latestTeam(db: Db, conversationId: string, profile: TeamRun['profile'] | null = null): TeamSummary | null {
  const r = getRow<TeamRow & { task_status: string | null }>(
    db,
    'SELECT r.*, t.status AS task_status FROM team_runs r LEFT JOIN tasks t ON t.id = r.task_id WHERE r.conversation_id = ? AND (? IS NULL OR r.profile = ?) ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1',
    conversationId,
    profile,
    profile,
  );
  if (!r) return null;
  const t = toTeam(r);
  // La última tarea terminó sin dejar otra: el trabajo se detuvo (cancelado o con error).
  const cut = !['awaiting', 'done', 'stopped'].includes(t.status) && ['failed', 'cancelled', 'succeeded'].includes(r.task_status ?? 'cancelled');
  return {
    id: t.id,
    kind: t.kind,
    profile: t.profile,
    size: t.size,
    sensitive: t.sensitive,
    status: cut ? 'stopped' : t.status,
    steps: t.steps.length,
    step: t.step,
    round: t.round,
    testCommand: t.testCommand,
    testStatus: t.testStatus,
    reviewResult: t.reviewResult,
    note: t.note || (cut ? 'El trabajo se detuvo antes de terminar.' : ''),
    members: getRows<{ role: string | null; agent: AgentId; status: string; input_tokens: number | null; output_tokens: number | null; duration_ms: number | null }>(
      db,
      'SELECT role, agent, status, input_tokens, output_tokens, duration_ms FROM agent_runs WHERE team_id = ? ORDER BY started_at, rowid',
      t.id,
    ).map((m) => ({ role: m.role ?? 'answer', agent: m.agent, status: m.status, inputTokens: m.input_tokens, outputTokens: m.output_tokens, durationMs: m.duration_ms })),
  };
}

export interface TeamStats {
  /** «direct»: una sola IA elegida a mano o sin equipo, con cambios aplicados. */
  group: WorkSize | 'direct';
  jobs: number;
  finished: number;
  approvedFirst: number;
  reviewed: number;
  medianTokens: number | null;
  medianSeconds: number | null;
}

const median = (list: number[]): number | null => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]! : null);

/** Resultados reales por tamaño de tarea, para saber si el equipo compensa. */
export function teamStats(db: Db): TeamStats[] {
  const rows = getRows<{ size: WorkSize; status: TeamStatus; round: number; review_result: ReviewResult | null; tokens: number | null; ms: number | null }>(
    db,
    `SELECT r.size, r.status, r.round, r.review_result, sum(coalesce(a.input_tokens, 0) + coalesce(a.output_tokens, 0)) AS tokens, sum(a.duration_ms) AS ms
       FROM team_runs r JOIN agent_runs a ON a.team_id = r.id WHERE r.kind = 'code' AND json_array_length(r.writers) > 0 GROUP BY r.id`,
  );
  const team = (['small', 'medium', 'large'] as const).map((size): TeamStats => {
    const g = rows.filter((r) => r.size === size);
    const done = g.filter((r) => r.status === 'done');
    return {
      group: size,
      jobs: g.length,
      finished: done.length,
      approvedFirst: g.filter((r) => r.review_result === 'approved' && r.round === 0).length,
      reviewed: g.filter((r) => r.review_result === 'approved' || r.review_result === 'changes').length,
      medianTokens: median(done.map((r) => r.tokens ?? 0)),
      medianSeconds: median(done.map((r) => Math.round((r.ms ?? 0) / 1000))),
    };
  });
  const direct = getRows<{ status: string; tokens: number; ms: number | null }>(
    db,
    "SELECT status, coalesce(input_tokens, 0) + coalesce(output_tokens, 0) AS tokens, duration_ms AS ms FROM agent_runs WHERE team_id IS NULL AND access = 'write' AND status IN ('succeeded', 'failed')",
  );
  const ok = direct.filter((r) => r.status === 'succeeded');
  return [
    ...team,
    { group: 'direct', jobs: direct.length, finished: ok.length, approvedFirst: 0, reviewed: 0, medianTokens: median(ok.map((r) => r.tokens)), medianSeconds: median(ok.map((r) => Math.round((r.ms ?? 0) / 1000))) },
  ];
}
