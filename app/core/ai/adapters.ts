import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENT_INFO, findBinary, OLLAMA_URL, parseClaudeRateLimit, type AgentId, type QuotaWindow } from './agents.ts';

/**
 * Adaptadores de los CLI oficiales (§10, §15). Cada uno traduce una petición común
 * (carpeta, instrucciones, acceso de lectura o escritura, sesión anterior) a los argumentos
 * del CLI y lee sus eventos JSON para ir mostrando la respuesta en vivo.
 *
 * Seguridad por agente:
 *  - Claude: --restricted (sin consola ni WebFetch; herramientas de archivos limitadas a las
 *    carpetas de trabajo) + --strict-mcp-config (sin conectores del usuario). En proyectos de
 *    investigación se permite además WebSearch (buscador oficial, sin descargar páginas).
 *    Lectura: --permission-mode plan. Escritura: acceptEdits.
 *  - Codex: sandbox read-only o workspace-write (sin red) y approval_policy="never".
 *  - Gemini (Antigravity): --sandbox y --mode plan o accept-edits.
 */

export type Access = 'read' | 'write';
export type ErrorKind = 'quota' | 'auth' | 'not_installed' | 'timeout' | 'network' | 'cancelled' | 'other';

export interface AgentRequest {
  agent: AgentId;
  cwd: string;
  prompt: string;
  access: Access;
  sessionId?: string | null;
  /** Carpetas adicionales de solo lectura (adjuntos). */
  addDirs?: string[];
  /** Imágenes adjuntas (Codex las recibe como -i). */
  images?: string[];
  timeoutMs?: number;
  /** Modo económico: menos razonamiento (menos tokens) cuando el CLI lo permite. */
  economy?: boolean;
  /**
   * Búsqueda web de Claude (solo consultas al buscador oficial; nunca descarga páginas ni ejecuta
   * nada). Solo en proyectos de investigación, autorizado por el usuario el 2026-12-05 (D-076).
   */
  webSearch?: boolean;
  /** Modelo de la IA local (Ollama). */
  model?: string;
}

export interface AgentCallbacks {
  /** Texto acumulado hasta el momento (se envía completo cada vez). */
  onText?: (text: string) => void;
  onSession?: (sessionId: string) => void;
  onQuota?: (windows: QuotaWindow[]) => void;
}

export interface AgentResult {
  ok: boolean;
  text: string;
  sessionId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Solo Claude: costo equivalente a la API. Con suscripción NO es un cobro. */
  costUsdEstimated: number | null;
  error: { kind: ErrorKind; message: string } | null;
}

export type AgentRunner = (req: AgentRequest, callbacks: AgentCallbacks, signal: AbortSignal) => Promise<AgentResult>;

const DEFAULT_TIMEOUT = 30 * 60_000;

export function classifyError(text: string): ErrorKind {
  if (/usage limit|rate[ _-]?limit|quota|\b429\b|limit reached|resource[ _]?exhausted|too many requests|limit exceeded|individual quota/i.test(text)) return 'quota';
  if (/not logged in|please (log|sign) ?in|log ?in again|sign in to|unauthori[sz]ed|\b401\b|authenticat|expired (token|session)|invalid.*credential/i.test(text)) return 'auth';
  if (/ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN|getaddrinfo|socket hang up|network error|could not connect/i.test(text)) return 'network';
  return 'other';
}

export function friendlyError(agent: AgentId, kind: ErrorKind, detail: string): string {
  const name = AGENT_INFO[agent].name;
  switch (kind) {
    case 'quota':
      return `${name} alcanzó su límite de uso. Elige otra IA para este mensaje o espera a que se renueve la cuota (puedes verla en Agentes IA).`;
    case 'auth':
      return `${name} no tiene la sesión iniciada. ${AGENT_INFO[agent].signIn}`;
    case 'not_installed':
      return `No se encontró ${AGENT_INFO[agent].tool} en este equipo.`;
    case 'timeout':
      return `${name} superó el tiempo máximo y se detuvo.`;
    case 'network':
      return `${name} no pudo conectarse. Revisa tu conexión a Internet y vuelve a intentarlo.`;
    case 'cancelled':
      return 'Respuesta detenida.';
    default:
      return `${name} no pudo completar la tarea${detail ? `: ${detail.split('\n').find((l) => l.trim())?.slice(0, 300)}` : '.'}`;
  }
}

/**
 * Antigravity bloquea en modo automático todo comando que no tenga una regla de permiso.
 * Se permiten SOLO comandos de lectura (listar, leer, buscar, consultar Git), con la línea completa
 * comprobada y sin caracteres que permitan encadenar otro comando (& | ; < > ` $ paréntesis y llaves).
 * Leer y escribir archivos del proyecto lo gestionan sus propias herramientas según --mode.
 */
const SAFE_ARGS = '( [^&|;<>`$(){}\\r\\n]*)?';
export const AGY_READONLY_COMMANDS =
  'regex:^(dir|ls|tree|type|cat|more|Get-ChildItem|gci|Get-Content|gc|Get-Item|Select-String|sls|findstr|where|git (status|log|diff|show|ls-files|branch|rev-parse))' +
  SAFE_ARGS +
  // Tuberías solo hacia comandos de formato y filtro que no modifican nada (sin bloques { } de código).
  `( ?\\| ?(Select-Object|select|Sort-Object|sort|Format-Table|ft|Format-List|fl|Measure-Object|measure|Where-Object|Out-String|Select-String)${SAFE_ARGS})*$`;

/** Argumentos de cada CLI. La entrada viaja por stdin salvo en Antigravity (no lo admite en texto). */
export function buildArgs(req: AgentRequest): { args: string[]; stdin: string | null } {
  const dirs = req.addDirs ?? [];
  if (req.agent === 'claude') {
    return {
      args: [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--restricted',
        '--strict-mcp-config',
        ...(req.webSearch ? ['--allowedTools', 'WebSearch'] : []),
        '--permission-mode',
        req.access === 'write' ? 'acceptEdits' : 'plan',
        ...dirs.flatMap((d) => ['--add-dir', d]),
        ...(req.economy ? ['--effort', 'low'] : []),
        ...(req.sessionId ? ['--resume', req.sessionId] : []),
      ],
      stdin: req.prompt,
    };
  }
  if (req.agent === 'codex') {
    const common = [
      '--json',
      '--skip-git-repo-check',
      '-C',
      req.cwd,
      '-s',
      req.access === 'write' ? 'workspace-write' : 'read-only',
      '-c',
      'approval_policy="never"',
      ...(req.economy ? ['-c', 'model_reasoning_effort="low"'] : []),
      ...(req.images ?? []).flatMap((i) => ['-i', i]),
    ];
    return { args: req.sessionId ? ['exec', ...common, 'resume', req.sessionId, '-'] : ['exec', ...common, '-'], stdin: req.prompt };
  }
  return {
    args: [
      '-p',
      req.prompt,
      '--output-format',
      'stream-json',
      '--mode',
      req.access === 'write' ? 'accept-edits' : 'plan',
      '--sandbox',
      '--settings',
      JSON.stringify({ permissions: { allow: [`command(${AGY_READONLY_COMMANDS})`] } }),
      '--print-timeout',
      '0',
      ...(req.economy ? ['--effort', 'low'] : []),
      ...dirs.flatMap((d) => ['--add-dir', d]),
      ...(req.sessionId ? ['--conversation', req.sessionId] : []),
    ],
    stdin: null,
  };
}

interface ParseState {
  text: string;
  final: string | null;
  sessionId: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cost: number | null;
  error: string | null;
  quota: QuotaWindow[] | null;
}

export function newParseState(): ParseState {
  return { text: '', final: null, sessionId: null, inputTokens: null, outputTokens: null, cost: null, error: null, quota: null };
}

/** Lee una línea JSON de cualquiera de los tres CLI y actualiza el estado. Devuelve true si cambió el texto. */
export function parseLine(agent: AgentId, line: string, s: ParseState): boolean {
  let e: Record<string, unknown>;
  try {
    e = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return false;
  }
  if (agent === 'claude') {
    if (typeof e['session_id'] === 'string') s.sessionId = e['session_id'];
    if (e['type'] === 'rate_limit_event') s.quota = parseClaudeRateLimit(e['rate_limit_info']);
    if (e['type'] === 'assistant') {
      const content = ((e['message'] as { content?: { type: string; text?: string }[] })?.content ?? []).filter((c) => c.type === 'text' && c.text);
      if (content.length) {
        s.text += (s.text ? '\n\n' : '') + content.map((c) => c.text).join('');
        return true;
      }
    }
    if (e['type'] === 'result' || ('result' in e && 'duration_api_ms' in e)) {
      if (typeof e['result'] === 'string') s.final = e['result'];
      if (typeof e['total_cost_usd'] === 'number') s.cost = e['total_cost_usd'];
      const u = e['usage'] as { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number } | undefined;
      if (u) {
        s.inputTokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
        s.outputTokens = u.output_tokens ?? null;
      }
      if (e['is_error'] === true || (typeof e['subtype'] === 'string' && e['subtype'] !== 'success')) s.error = String(e['result'] ?? e['subtype'] ?? 'error');
    }
    return false;
  }
  if (agent === 'codex') {
    if (e['type'] === 'thread.started' && typeof e['thread_id'] === 'string') s.sessionId = e['thread_id'];
    const item = e['item'] as { type?: string; text?: string } | undefined;
    if (e['type'] === 'item.completed' && item?.type === 'agent_message' && item.text) {
      s.text += (s.text ? '\n\n' : '') + item.text;
      s.final = item.text;
      return true;
    }
    if (e['type'] === 'turn.completed') {
      const u = e['usage'] as { input_tokens?: number; output_tokens?: number } | undefined;
      s.inputTokens = u?.input_tokens ?? null;
      s.outputTokens = u?.output_tokens ?? null;
    }
    if (e['type'] === 'turn.failed' || e['type'] === 'error') {
      const err = (e['error'] as { message?: string } | undefined)?.message ?? (e['message'] as string | undefined);
      s.error = err ?? 'Error de Codex';
    }
    return false;
  }
  // Antigravity
  if (e['event'] === 'init') s.sessionId = (e['conversation_id'] as string | undefined) ?? s.sessionId;
  const step = e['step_update'] as { conversation_id?: string; step_type?: string; text_delta?: string } | undefined;
  if (step?.conversation_id) s.sessionId = step.conversation_id;
  if (step?.step_type === 'agent_response' && step.text_delta) {
    s.text += step.text_delta;
    return true;
  }
  const result = e['result'] as
    | {
        status?: string;
        response?: string;
        conversation_id?: string;
        usage?: { input_tokens?: number; output_tokens?: number };
        error?: string;
        denied_actions?: { action?: string; display_name?: string; target?: string }[];
      }
    | undefined;
  if (e['event'] === 'result' && result) {
    if (result.conversation_id) s.sessionId = result.conversation_id;
    if (typeof result.response === 'string') s.final = result.response;
    s.inputTokens = result.usage?.input_tokens ?? null;
    s.outputTokens = result.usage?.output_tokens ?? null;
    if (result.status && result.status !== 'SUCCESS') s.error = result.error ?? result.status;
    // Antigravity bloqueó una acción por seguridad y no llegó a responder.
    if (!result.response?.trim() && result.denied_actions?.length) {
      const what = result.denied_actions.map((d) => d.target ?? d.display_name ?? d.action).filter(Boolean).join(', ');
      s.error = `permiso denegado: se bloqueó por seguridad una acción no permitida (${what}).`;
    }
  }
  return false;
}

function killTree(pid: number | undefined): void {
  if (pid !== undefined) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined);
}

const MAX_INLINE_CHARS = 30_000;

/**
 * La IA local no tiene herramientas: no puede abrir archivos. El texto ya extraído de los adjuntos
 * (PDF, Word…) se incluye en el mensaje, solo si está dentro de las carpetas de adjuntos permitidas.
 */
export function inlineExtractedText(prompt: string, allowedDirs: string[]): string {
  const parts: string[] = [];
  let budget = MAX_INLINE_CHARS;
  const out = prompt.replace(/Texto extraído \(léelo en lugar del original\): (.+)/g, (line, raw: string) => {
    const file = path.resolve(raw.trim());
    const allowed = allowedDirs.some((d) => {
      const dir = path.resolve(d);
      return file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
    });
    if (!allowed || budget <= 0 || !fs.existsSync(file)) return line;
    const text = fs.readFileSync(file, 'utf8').slice(0, budget);
    budget -= text.length;
    parts.push(`--- Contenido del adjunto ${parts.length + 1} ---\n${text}`);
    // El modelo local no abre rutas: se le indica que el texto ya está en el mensaje.
    return `Su texto está incluido al final de este mensaje (adjunto ${parts.length}).`;
  });
  return parts.length ? `${out}\n\n${parts.join('\n\n')}` : out;
}

/** Instrucción de sistema para el modelo local: los modelos pequeños se niegan sin ella. */
export const LOCAL_SYSTEM =
  'Eres el asistente personal del usuario dentro de SpookyWorkspace. Los documentos adjuntos son del propio usuario y te los comparte para que los leas: léelos y responde con precisión usando su contenido. No puedes abrir archivos ni rutas: todo lo que necesitas está en el mensaje. Responde siempre en español, de forma breve y clara. Si un dato no está en el mensaje, dilo; no inventes.';

/**
 * IA local con Ollama (§14): gratis y sin Internet, solo responde (sin herramientas ni archivos).
 * Habla con la API local de Ollama (127.0.0.1) y transmite la respuesta en vivo.
 */
const runOllama: AgentRunner = async (req, callbacks, signal) => {
  const base: AgentResult = { ok: false, text: '', sessionId: null, inputTokens: null, outputTokens: null, costUsdEstimated: 0, error: null };
  const timeout = AbortSignal.timeout(req.timeoutMs ?? DEFAULT_TIMEOUT);
  const both = AbortSignal.any([signal, timeout]);
  let res: Response;
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: req.model ?? 'llama3.2:3b', stream: true, messages: [
          { role: 'system', content: LOCAL_SYSTEM },
          // Carpetas de adjuntos y la de trabajo (en proyectos sin carpeta, los adjuntos están ahí).
          { role: 'user', content: inlineExtractedText(req.prompt, [...(req.addDirs ?? []), req.cwd]) },
        ], options: { num_ctx: 8192 } }),
      signal: both,
    });
  } catch {
    if (signal.aborted) return { ...base, error: { kind: 'cancelled', message: friendlyError('local', 'cancelled', '') } };
    if (timeout.aborted) return { ...base, error: { kind: 'timeout', message: friendlyError('local', 'timeout', '') } };
    return { ...base, error: { kind: 'not_installed', message: 'Ollama no está abierto. Ábrelo desde el menú Inicio y vuelve a intentarlo.' } };
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    const missing = res.status === 404 || /not found/i.test(detail);
    return { ...base, error: { kind: 'other', message: missing ? `Falta el modelo ${req.model ?? ''} en Ollama: ejecuta «ollama pull ${req.model ?? 'llama3.2:3b'}».` : `Ollama respondió con un error (${res.status}).` } };
  }
  let text = '';
  let buffer = '';
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  const decoder = new TextDecoder();
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const e = JSON.parse(line) as { message?: { content?: string }; done?: boolean; prompt_eval_count?: number; eval_count?: number; error?: string };
        if (e.error) return { ...base, text, error: { kind: 'other', message: `Ollama: ${e.error}` } };
        if (e.message?.content) {
          text += e.message.content;
          callbacks.onText?.(text);
        }
        if (e.done) {
          inputTokens = e.prompt_eval_count ?? null;
          outputTokens = e.eval_count ?? null;
        }
      }
    }
  } catch {
    if (signal.aborted) return { ...base, text, error: { kind: 'cancelled', message: friendlyError('local', 'cancelled', '') } };
    if (timeout.aborted) return { ...base, text, error: { kind: 'timeout', message: friendlyError('local', 'timeout', '') } };
    return { ...base, text, error: { kind: 'network', message: 'Se cortó la conexión con Ollama.' } };
  }
  if (!text.trim()) return { ...base, error: { kind: 'other', message: 'La IA local no devolvió respuesta.' } };
  return { ...base, ok: true, text: text.trim(), inputTokens, outputTokens };
};

/** Ejecutor real: lanza el CLI oficial y transmite su respuesta (la IA local va por la API de Ollama). */
export const runAgentCli: AgentRunner = (req, callbacks, signal) => {
  if (req.agent === 'local') return runOllama(req, callbacks, signal);
  return runCli(req, callbacks, signal);
};

/** Windows limita la línea de comandos a unos 32 000 caracteres (las comillas se escapan y cuentan doble). */
const MAX_ARG_CHARS = 24_000;

/** Antigravity recibe el texto como argumento: si es largo, viaja en un archivo temporal de solo lectura. */
export function promptAsFile(req: AgentRequest): { req: AgentRequest; dir: string | null } {
  if (req.agent !== 'gemini' || req.prompt.length + (req.prompt.match(/["\\]/g)?.length ?? 0) <= MAX_ARG_CHARS) return { req, dir: null };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spooky-'));
  const file = path.join(dir, 'peticion.md');
  fs.writeFileSync(file, req.prompt, 'utf8');
  return { req: { ...req, addDirs: [...(req.addDirs ?? []), dir], prompt: `Lee completo el archivo ${file}: contiene tus reglas y la petición. Síguelo y responde en español.` }, dir };
}

const runCli: AgentRunner = async (original, callbacks, signal) => {
  const { req, dir } = promptAsFile(original);
  try {
    return await spawnCli(req, callbacks, signal);
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
};

const spawnCli: AgentRunner = (req, callbacks, signal) =>
  new Promise((resolve) => {
    const bin = findBinary(req.agent);
    const base: AgentResult = { ok: false, text: '', sessionId: req.sessionId ?? null, inputTokens: null, outputTokens: null, costUsdEstimated: null, error: null };
    if (!bin) return resolve({ ...base, error: { kind: 'not_installed', message: friendlyError(req.agent, 'not_installed', '') } });

    const { args, stdin } = buildArgs(req);
    const child = spawn(bin, args, { cwd: req.cwd, windowsHide: true, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    const state = newParseState();
    let buffer = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, req.timeoutMs ?? DEFAULT_TIMEOUT);
    const onAbort = () => killTree(child.pid);
    signal.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const hadSession = state.sessionId;
        const quotaBefore = state.quota;
        if (parseLine(req.agent, line, state)) callbacks.onText?.(state.text);
        if (state.sessionId && state.sessionId !== hadSession) callbacks.onSession?.(state.sessionId);
        if (state.quota && state.quota !== quotaBefore) callbacks.onQuota?.(state.quota);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => (stderr = (stderr + d).slice(-20_000)));
    if (stdin !== null) child.stdin.end(stdin, 'utf8');
    else child.stdin.end();

    let done = false;
    const finish = (code: number | null, spawnError?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      if (buffer.trim() && parseLine(req.agent, buffer.trim(), state)) callbacks.onText?.(state.text);
      const text = (state.final ?? state.text).trim();
      const result: AgentResult = {
        ...base,
        text,
        sessionId: state.sessionId ?? base.sessionId,
        inputTokens: state.inputTokens,
        outputTokens: state.outputTokens,
        costUsdEstimated: state.cost,
      };
      if (signal.aborted) return resolve({ ...result, error: { kind: 'cancelled', message: friendlyError(req.agent, 'cancelled', '') } });
      if (timedOut) return resolve({ ...result, error: { kind: 'timeout', message: friendlyError(req.agent, 'timeout', '') } });
      if (spawnError) return resolve({ ...result, error: { kind: 'not_installed', message: friendlyError(req.agent, 'not_installed', spawnError.message) } });
      if (state.error || code !== 0 || !text) {
        const detail = [state.error, stderr].filter(Boolean).join('\n') || (text ? '' : 'El agente no devolvió respuesta.');
        const kind = classifyError(detail);
        return resolve({ ...result, error: { kind, message: friendlyError(req.agent, kind, detail) } });
      }
      resolve({ ...result, ok: true });
    };
    child.on('error', (err) => finish(null, err));
    child.on('close', (code) => finish(code));
  });
