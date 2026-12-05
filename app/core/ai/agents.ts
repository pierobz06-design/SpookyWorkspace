import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getRow, run, type Db } from '../db/database.ts';
import { getSetting } from '../settings.ts';

/**
 * Registro de agentes (§10, §14). Cada uno se usa SOLO mediante su CLI oficial, con la sesión
 * que el propio usuario inició. Nunca se leen ni se copian sus tokens (§8).
 * Las rutas se detectan en cada comprobación: las extensiones cambian de carpeta al actualizarse.
 */

export const AGENT_IDS = ['claude', 'codex', 'gemini', 'local'] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export const AGENT_INFO: Record<AgentId, { name: string; vendor: string; tool: string; signIn: string }> = {
  claude: { name: 'Claude', vendor: 'Anthropic', tool: 'Claude Code', signIn: 'Inicia sesión desde la extensión Claude Code de VS Code.' },
  codex: { name: 'Codex', vendor: 'OpenAI', tool: 'Codex CLI', signIn: 'Inicia sesión desde la extensión de ChatGPT/Codex en VS Code.' },
  gemini: { name: 'Gemini', vendor: 'Google', tool: 'Antigravity CLI', signIn: 'Abre Antigravity CLI y elige iniciar sesión con Google.' },
  local: { name: 'IA local', vendor: 'Ollama', tool: 'Ollama (en tu PC)', signIn: 'Abre Ollama y descarga el modelo (ollama pull llama3.2:3b).' },
};

/** API de Ollama: solo en este PC (Ollama escucha en 127.0.0.1). */
export const OLLAMA_URL = 'http://127.0.0.1:11434';

/** Modelos descargados en Ollama (null si Ollama no responde). */
export async function ollamaModels(timeoutMs = 3000): Promise<{ name: string; size: number }[] | null> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    return ((await res.json()) as { models?: { name: string; size: number }[] }).models ?? [];
  } catch {
    return null;
  }
}

export interface QuotaWindow {
  label: string;
  /** Porcentaje disponible (0–100) o null si el proveedor no lo informa. */
  remainingPercent: number | null;
  resetsAt: string | null;
}

export interface QuotaInfo {
  windows: QuotaWindow[];
  source: string;
  updatedAt: string;
}

export interface AgentStatus {
  id: AgentId;
  name: string;
  vendor: string;
  tool: string;
  installed: boolean;
  version: string | null;
  /** true/false si se pudo comprobar; null si se desconoce. */
  signedIn: boolean | null;
  detail: string | null;
  quota: QuotaInfo | null;
  checkedAt: string;
}

const EXT_DIR = path.join(os.homedir(), '.vscode', 'extensions');

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Extensión más reciente que contiene el binario (p. ej. anthropic.claude-code-2.1.336-win32-x64). */
function fromExtension(prefix: RegExp, relative: string): { file: string; version: string } | null {
  if (!fs.existsSync(EXT_DIR)) return null;
  const candidates = fs
    .readdirSync(EXT_DIR)
    .map((name) => ({ name, version: prefix.exec(name)?.[1] }))
    .filter((c): c is { name: string; version: string } => Boolean(c.version))
    .sort((a, b) => compareVersions(b.version, a.version));
  for (const c of candidates) {
    const file = path.join(EXT_DIR, c.name, relative);
    if (fs.existsSync(file)) return { file, version: c.version };
  }
  return null;
}

function fromPath(names: string[]): string | null {
  for (const dir of (process.env['PATH'] ?? '').split(path.delimiter)) {
    for (const n of names) {
      const file = path.join(dir, n);
      if (dir && fs.existsSync(file)) return file;
    }
  }
  return null;
}

export function findBinary(id: AgentId): string | null {
  if (id === 'claude') return fromExtension(/^anthropic\.claude-code-([\d.]+)-win32-x64$/, 'resources/native-binary/claude.exe')?.file ?? fromPath(['claude.exe']);
  if (id === 'codex') return fromExtension(/^openai\.chatgpt-([\d.]+)-win32-x64$/, 'bin/windows-x86_64/codex.exe')?.file ?? fromPath(['codex.exe']);
  if (id === 'local') {
    const ollama = path.join(process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Ollama', 'ollama.exe');
    return fs.existsSync(ollama) ? ollama : fromPath(['ollama.exe']);
  }
  const agy = path.join(os.homedir(), '.gemini', 'bin', 'agy.exe');
  return fs.existsSync(agy) ? agy : fromPath(['agy.exe']);
}

export function exec(file: string, args: string[], timeout = 30_000): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as NodeJS.ErrnoException).code === 'number' ? Number((error as NodeJS.ErrnoException).code) : 1) : 0;
      resolve({ code, out: `${stdout ?? ''}\n${stderr ?? ''}` });
    });
  });
}

/** "Gemini Models\tWeekly Limit Remaining\t100%\t2026-12-12T04:23:42Z" → ventanas de cuota. */
export function parseAgyUsage(out: string): QuotaWindow[] {
  const windows: QuotaWindow[] = [];
  for (const line of out.split(/\r?\n/)) {
    const cols = line.split('\t').map((c) => c.trim());
    if (cols.length < 3 || !/^Gemini/i.test(cols[0] ?? '')) continue;
    const pct = Number.parseFloat((cols[2] ?? '').replace('%', ''));
    const label = /weekly/i.test(cols[1] ?? '') ? 'Semanal' : /five hour|5 ?h/i.test(cols[1] ?? '') ? 'Ventana de 5 h' : (cols[1] ?? '');
    windows.push({ label, remainingPercent: Number.isFinite(pct) ? pct : null, resetsAt: cols[3] && !cols[3].startsWith('1970') ? cols[3] : null });
  }
  return windows;
}

/** rate_limit_event de Claude → ventanas de cuota. */
export function parseClaudeRateLimit(info: unknown): QuotaWindow[] {
  const w = (info as { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> } | null)?.unifiedWindows;
  if (!w) return [];
  const labels: Record<string, string> = { five_hour: 'Ventana de 5 h', seven_day: 'Semanal' };
  return Object.entries(w).map(([k, v]) => ({
    label: labels[k] ?? k,
    remainingPercent: typeof v.utilization === 'number' ? Math.max(0, Math.round((1 - v.utilization) * 100)) : null,
    resetsAt: typeof v.resetsAt === 'number' ? new Date(v.resetsAt * 1000).toISOString() : null,
  }));
}

export function saveQuota(db: Db, agent: AgentId, windows: QuotaWindow[], source: string): void {
  if (!windows.length) return;
  const now = new Date().toISOString();
  run(
    db,
    `INSERT INTO agent_quota (agent, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(agent) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    agent,
    JSON.stringify({ windows, source }),
    now,
  );
}

export function loadQuota(db: Db, agent: AgentId): QuotaInfo | null {
  const row = getRow<{ data: string; updated_at: string }>(db, 'SELECT data, updated_at FROM agent_quota WHERE agent = ?', agent);
  if (!row) return null;
  const data = JSON.parse(row.data) as { windows: QuotaWindow[]; source: string };
  return { windows: data.windows, source: data.source, updatedAt: row.updated_at };
}

/** Versión sin arrancar el programa cuando es posible (nombre de la extensión o archivo de versión). */
async function versionOf(id: AgentId, bin: string): Promise<string | null> {
  if (id === 'claude') {
    const fromFolder = /anthropic\.claude-code-([\d.]+)-win32/.exec(bin)?.[1];
    if (fromFolder) return fromFolder;
  }
  if (id === 'gemini') {
    try {
      return (JSON.parse(fs.readFileSync(path.join(path.dirname(bin), 'agy.version.json'), 'utf8')) as { version?: string }).version ?? null;
    } catch {
      /* se pregunta al programa */
    }
  }
  return (await exec(bin, ['--version'], 15_000)).out.match(/\d+\.\d+\.\d+(?:[-.\w]*)?/)?.[0] ?? null;
}

async function signInState(db: Db, id: AgentId, bin: string): Promise<{ signedIn: boolean | null; detail: string | null }> {
  if (id === 'claude') {
    const r = await exec(bin, ['auth', 'status']);
    try {
      const s = JSON.parse(r.out.slice(r.out.indexOf('{'), r.out.lastIndexOf('}') + 1)) as { loggedIn?: boolean; authMethod?: string };
      const signedIn = s.loggedIn === true;
      return { signedIn, detail: signedIn ? `Sesión con ${s.authMethod === 'claude.ai' ? 'tu suscripción de Claude' : (s.authMethod ?? 'cuenta')}` : null };
    } catch {
      return { signedIn: null, detail: null };
    }
  }
  if (id === 'local') {
    // Sin cuenta: «con sesión» significa Ollama abierto y el modelo elegido descargado.
    const models = await ollamaModels();
    if (models === null) return { signedIn: false, detail: 'Ollama está instalado pero no está abierto. Ábrelo desde el menú Inicio.' };
    const wanted = getSetting(db, 'agents.localModel');
    const m = models.find((x) => x.name === wanted || x.name === `${wanted}:latest`);
    if (!m) return { signedIn: false, detail: `Falta el modelo ${wanted}: ejecuta «ollama pull ${wanted}».` };
    return { signedIn: true, detail: `Modelo ${m.name} (${(m.size / 1e9).toFixed(1)} GB) · gratis, sin Internet, solo responde` };
  }
  if (id === 'codex') {
    const r = await exec(bin, ['login', 'status']);
    const signedIn = /logged in/i.test(r.out) && !/not logged in/i.test(r.out);
    return { signedIn, detail: signedIn ? (/chatgpt/i.test(r.out) ? 'Sesión con tu cuenta de ChatGPT' : 'Sesión iniciada') : null };
  }
  // Antigravity: `agy usage` dice a la vez si hay sesión y cuánta cuota queda (una sola llamada).
  const r = await exec(bin, ['usage']);
  if (/sign in/i.test(r.out)) return { signedIn: false, detail: null };
  const windows = parseAgyUsage(r.out);
  if (!windows.length) return { signedIn: r.code === 0 ? true : null, detail: null };
  saveQuota(db, 'gemini', windows, 'agy usage');
  return { signedIn: true, detail: 'Sesión con tu cuenta de Google' };
}

/** Comprueba instalación, versión y sesión sin consumir cuota (no se envía ningún mensaje al modelo). */
export async function checkAgent(db: Db, id: AgentId): Promise<AgentStatus> {
  const info = AGENT_INFO[id];
  const base = { id, name: info.name, vendor: info.vendor, tool: info.tool, checkedAt: new Date().toISOString() };
  const bin = findBinary(id);
  if (!bin) return { ...base, installed: false, version: null, signedIn: null, detail: `${info.tool} no está instalado.`, quota: null };
  const [version, state] = await Promise.all([versionOf(id, bin), signInState(db, id, bin)]);
  const detail = state.signedIn === false ? `Sin sesión. ${info.signIn}` : state.detail;
  return { ...base, installed: true, version, signedIn: state.signedIn, detail, quota: loadQuota(db, id) };
}

const CACHE_MS = 10 * 60_000;
let cache: { at: number; statuses: AgentStatus[] } | null = null;

/** Último estado conocido sin lanzar comprobaciones (null si aún no se comprobó). */
export function cachedAgentStatuses(): AgentStatus[] | null {
  return cache?.statuses ?? null;
}
let inflight: Promise<AgentStatus[]> | null = null;

/**
 * Estado de las tres IA. Se guarda 10 minutos y nunca se lanzan dos comprobaciones a la vez.
 * El servidor lo calcula al arrancar, en segundo plano, para que la interfaz lo tenga al instante.
 */
export function agentStatuses(db: Db, refresh = false): Promise<AgentStatus[]> {
  if (!refresh && cache && Date.now() - cache.at < CACHE_MS) {
    return Promise.resolve(cache.statuses.map((s) => ({ ...s, quota: loadQuota(db, s.id) })));
  }
  inflight ??= Promise.all(AGENT_IDS.map((id) => checkAgent(db, id)))
    .then((statuses) => {
      cache = { at: Date.now(), statuses };
      return statuses;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
