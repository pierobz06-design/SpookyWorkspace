import { timingSafeEqual } from 'node:crypto';
import { analyzeSystem, dbStats, maintainDatabase } from '../core/optimize.ts';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { runAgentCli, type AgentRunner } from '../core/ai/adapters.ts';
import type { AppConfig } from '../core/config.ts';
import { createBackup, listBackups } from '../core/db/backup.ts';
import type { Db } from '../core/db/database.ts';
import { schemaVersion } from '../core/db/migrations.ts';
import { homeSummary } from '../core/home.ts';
import { TaskQueue, TaskQueueError } from '../core/queue/taskQueue.ts';
import { search } from '../core/search.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting, setSetting, SETTINGS } from '../core/settings.ts';
import { isEmergencyStopped, setEmergencyStop } from '../core/system.ts';
import { PathAccessError } from '../core/security/pathGuard.ts';
import { ProjectError, validateProjectsRoot } from '../workspace/projects.ts';
import { WorkspaceRuntime } from '../workspace/runtime.ts';
import { registerAgentRoutes } from './routes/agents.ts';
import { defaultCloudDeps, testCloudDeps, type CloudDeps } from '../workspace/cloud.ts';
import { registerMemoryRoutes } from './routes/memory.ts';
import { registerBusinessRoutes } from './routes/business.ts';
import { registerFinderRoutes } from './routes/finder.ts';
import { ProspectFinder, type FinderOptions } from '../business/finder.ts';
import { lessonsFile } from '../workspace/lessons.ts';
import { registerWorkspaceRoutes } from './routes/workspace.ts';
import { StaticFiles } from './static.ts';

export const SESSION_COOKIE = 'sw_session';
export const TOKEN_HEADER = 'x-spooky-token';

export interface AppDeps {
  config: AppConfig;
  db: Db;
  /** Token de sesión local, generado en cada arranque. */
  token: string;
  startedAt?: Date;
  /** Se llama en cada petición autenticada (para el cierre por inactividad). */
  onActivity?: () => void;
  /** Cierre ordenado solicitado desde la interfaz. */
  onShutdownRequest?: () => void;
  /** Carpeta de la interfaz compilada; por defecto config.webDir. */
  webDir?: string;
  /** Vigilantes y procesos del módulo Workspace; si falta, se crea uno propio. */
  workspace?: WorkspaceRuntime;
  /** Ejecutor de IA para funciones directas (borradores comerciales). En pruebas, uno simulado o ninguno. */
  agentRunner?: AgentRunner;
  /** Ejecutor de los CLI en la nube (Fase 15). En pruebas, uno simulado; sin él, nunca se llama a los reales. */
  cloudDeps?: CloudDeps;
  /** Solo pruebas: buscador de clientes sin conexión. */
  finder?: Pick<FinderOptions, 'fetcher' | 'analyze'>;
}

const PUBLIC_EXACT = new Set(['/api/health', '/auth/session', '/theme-init.js', '/favicon.svg']);
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost']);

const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
};

const UNAUTHORIZED_PAGE = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>SpookyWorkspace</title>
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><main><h1>Sesión no válida</h1><p>Abre SpookyWorkspace desde su acceso directo para iniciar una sesión segura.</p></main></body></html>`;

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

function hostnameOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
}

function pathOf(url: string): string {
  const raw = url.split('?')[0] ?? '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function isPublic(route: string): boolean {
  return PUBLIC_EXACT.has(route) || route.startsWith('/assets/');
}

const emergencyBody = z.object({ reason: z.string().trim().max(500).optional() }).strict();
const backupBody = z.object({ label: z.string().trim().max(40).optional() }).strict();
const settingsPatch = z
  .object({
    theme: SETTINGS['appearance.theme'].removeDefault(),
    sidebarCollapsed: SETTINGS['appearance.sidebarCollapsed'].removeDefault(),
    idleShutdownMinutes: SETTINGS['system.idleShutdownMinutes'].removeDefault(),
    backupsRetention: SETTINGS['backups.retention'].removeDefault(),
    projectsDefaultRoot: SETTINGS['projects.defaultRoot'].removeDefault(),
    vscodeAutoOpen: SETTINGS['vscode.autoOpen'].removeDefault(),
    agentsDefault: SETTINGS['agents.default'].removeDefault(),
    agentsDisabled: SETTINGS['agents.disabled'].removeDefault(),
    agentsFailover: SETTINGS['agents.failover'].removeDefault(),
    budgetDailyRuns: SETTINGS['budget.dailyRuns'].removeDefault(),
    budgetProjectDailyRuns: SETTINGS['budget.projectDailyRuns'].removeDefault(),
  })
  .partial()
  .strict();
const searchQuery = z.object({ q: z.string().max(200).default(''), limit: z.coerce.number().int().min(1).max(50).default(20) });
const taskParams = z.object({ id: z.uuid() });
const reviewBody = z.object({ decision: z.enum(['retry', 'cancel', 'mark_succeeded']) }).strict();

function readSettings(db: Db) {
  return {
    theme: getSetting(db, 'appearance.theme'),
    sidebarCollapsed: getSetting(db, 'appearance.sidebarCollapsed'),
    idleShutdownMinutes: getSetting(db, 'system.idleShutdownMinutes'),
    backupsRetention: getSetting(db, 'backups.retention'),
    maxConcurrency: getSetting(db, 'agents.maxConcurrency'),
    projectsDefaultRoot: getSetting(db, 'projects.defaultRoot'),
    vscodeAutoOpen: getSetting(db, 'vscode.autoOpen'),
    agentsDefault: getSetting(db, 'agents.default'),
    agentsDisabled: getSetting(db, 'agents.disabled'),
    agentsFailover: getSetting(db, 'agents.failover'),
    budgetDailyRuns: getSetting(db, 'budget.dailyRuns'),
    budgetProjectDailyRuns: getSetting(db, 'budget.projectDailyRuns'),
  };
}

/** Rutas registradas por cada instancia (para la validación automática de seguridad, Fase 8). */
const ROUTES = new WeakMap<FastifyInstance, { method: string; url: string }[]>();
export function registeredRoutes(app: FastifyInstance): { method: string; url: string }[] {
  return ROUTES.get(app) ?? [];
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, db, token } = deps;
  const startedAt = deps.startedAt ?? new Date();
  const queue = new TaskQueue(db);
  const web = new StaticFiles(deps.webDir ?? config.webDir, { cache: config.env === 'production' });
  const workspace = deps.workspace ?? new WorkspaceRuntime(db, config);
  const ownsWorkspace = deps.workspace === undefined;

  const app = Fastify({
    logger: config.env === 'test' ? false : { level: config.env === 'production' ? 'warn' : 'info' },
    bodyLimit: 1024 * 1024,
  });

  const routes: { method: string; url: string }[] = [];
  ROUTES.set(app, routes);
  app.addHook('onRoute', (r) => {
    for (const m of Array.isArray(r.method) ? r.method : [r.method]) routes.push({ method: String(m), url: r.url });
  });

  const deny = (req: FastifyRequest, reply: FastifyReply, status: number, message: string) => {
    audit(db, { actor: 'http', action: 'http.denied', target: `${req.method} ${pathOf(req.url)}`, outcome: 'denied', details: { status, message } });
    const wantsHtml = req.method === 'GET' && !pathOf(req.url).startsWith('/api/') && (req.headers.accept ?? '').includes('text/html');
    if (status === 401 && wantsHtml) return reply.code(401).type('text/html; charset=utf-8').send(UNAUTHORIZED_PAGE);
    return reply.code(status).send({ error: message });
  };

  app.addHook('onRequest', async (req, reply) => {
    // 1. Protección contra DNS rebinding: solo se aceptan nombres locales.
    const host = hostnameOf(req.headers.host);
    if (!host || !LOOPBACK_HOSTNAMES.has(host)) return deny(req, reply, 403, 'Host no permitido.');

    // 2. Peticiones que modifican datos: deben venir de la propia aplicación.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin !== undefined && !LOOPBACK_HOSTNAMES.has(hostnameOf(origin) ?? '')) return deny(req, reply, 403, 'Origen no permitido.');
      const site = req.headers['sec-fetch-site'];
      if (site !== undefined && site !== 'same-origin' && site !== 'none') return deny(req, reply, 403, 'Petición entre sitios no permitida.');
    }

    // 3. Autenticación con el token local (cookie de sesión o cabecera).
    const route = pathOf(req.url);
    if (isPublic(route)) return;
    const header = req.headers[TOKEN_HEADER];
    const provided = (typeof header === 'string' ? header : undefined) ?? readCookie(req.headers.cookie, SESSION_COOKIE);
    if (!provided || !safeEqual(provided, token)) return deny(req, reply, 401, 'Sesión no válida. Abre SpookyWorkspace desde su acceso directo.');
    deps.onActivity?.();
  });

  app.addHook('onSend', async (req, reply, payload) => {
    // Una ruta puede fijar una política más estricta (imágenes, adjuntos): no se sobrescribe.
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!reply.hasHeader(k)) reply.header(k, v);
    if (req.url.startsWith('/api/') || req.url.startsWith('/auth/')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: 'Datos no válidos.', issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    if (error instanceof TaskQueueError) return reply.code(409).send({ error: error.message });
    if (error instanceof PathAccessError) return reply.code(403).send({ error: error.message });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    // Avisos propios para el usuario: una web que no abre o una IA no disponible no son fallos de la app.
    if (error instanceof ProjectError) return reply.code(status).send({ error: error.message });
    if (status >= 500) {
      req.log.error(error);
      return reply.code(500).send({ error: 'Error interno. Revisa el registro del servidor.' });
    }
    return reply.code(status).send({ error: (error as Error).message });
  });

  // --- Rutas públicas ---
  app.get('/api/health', async () => ({ status: 'ok' }));

  /** Canjea el token del acceso directo por una cookie de sesión y limpia la URL. */
  app.get('/auth/session', async (req, reply) => {
    const t = (req.query as Record<string, unknown>)['t'];
    if (typeof t !== 'string' || !safeEqual(t, token)) return deny(req, reply, 401, 'Enlace de sesión no válido o caducado.');
    reply.header('set-cookie', `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`);
    return reply.redirect('/', 303);
  });

  // --- Sistema ---
  app.get('/api/system/status', async () => ({
    env: config.env,
    version: config.version,
    schemaVersion: schemaVersion(db),
    startedAt: startedAt.toISOString(),
    uptimeSeconds: Math.round((Date.now() - startedAt.getTime()) / 1000),
    emergencyStop: isEmergencyStopped(db),
    queue: queue.counts(),
  }));

  app.post('/api/system/emergency-stop', async (req) => {
    const body = emergencyBody.parse(req.body ?? {});
    setEmergencyStop(db, true, 'usuario', body.reason);
    return { emergencyStop: true };
  });

  app.post('/api/system/resume', async () => {
    setEmergencyStop(db, false, 'usuario');
    return { emergencyStop: false };
  });

  app.post('/api/system/shutdown', async (_req, reply) => {
    if (!deps.onShutdownRequest) return reply.code(501).send({ error: 'El cierre no está disponible en este modo.' });
    audit(db, { actor: 'usuario', action: 'system.shutdown_request', outcome: 'ok' });
    reply.raw.once('finish', () => setTimeout(() => deps.onShutdownRequest?.(), 50));
    return { closing: true };
  });

  // Autooptimización (§23): sugerencias con evidencia y mantenimiento de bajo riesgo con copia previa.
  app.get('/api/system/optimize', async () => ({ findings: analyzeSystem(db), db: dbStats(db), lastMaintenance: getSetting(db, 'maintenance.lastRun') || null }));
  app.post('/api/system/maintain', async (req) => {
    const { vacuum } = z.object({ vacuum: z.boolean().default(false) }).strict().parse(req.body ?? {});
    return maintainDatabase(db, config.backupsDir, { vacuum, actor: 'usuario' });
  });

  app.get('/api/system/backups', async () => ({
    backups: listBackups(config.backupsDir).map(({ name, sizeBytes, createdAt }) => ({ name, sizeBytes, createdAt })),
  }));

  app.post('/api/system/backups', async (req, reply) => {
    const body = backupBody.parse(req.body ?? {});
    const info = createBackup(db, config.backupsDir, {
      ...(body.label ? { label: body.label } : {}),
      retention: getSetting(db, 'backups.retention'),
    });
    audit(db, { actor: 'usuario', action: 'db.backup', target: info.name, outcome: 'ok' });
    return reply.code(201).send({ name: info.name, sizeBytes: info.sizeBytes, createdAt: info.createdAt });
  });

  // --- Ajustes ---
  app.get('/api/settings', async () => readSettings(db));

  app.patch('/api/settings', async (req) => {
    const patch = settingsPatch.parse(req.body ?? {});
    const changed: Record<string, unknown> = {};
    if (patch.theme !== undefined) changed['appearance.theme'] = setSetting(db, 'appearance.theme', patch.theme);
    if (patch.sidebarCollapsed !== undefined) changed['appearance.sidebarCollapsed'] = setSetting(db, 'appearance.sidebarCollapsed', patch.sidebarCollapsed);
    if (patch.idleShutdownMinutes !== undefined) changed['system.idleShutdownMinutes'] = setSetting(db, 'system.idleShutdownMinutes', patch.idleShutdownMinutes);
    if (patch.backupsRetention !== undefined) changed['backups.retention'] = setSetting(db, 'backups.retention', patch.backupsRetention);
    if (patch.projectsDefaultRoot !== undefined) {
      changed['projects.defaultRoot'] = setSetting(db, 'projects.defaultRoot', validateProjectsRoot(patch.projectsDefaultRoot));
    }
    if (patch.vscodeAutoOpen !== undefined) changed['vscode.autoOpen'] = setSetting(db, 'vscode.autoOpen', patch.vscodeAutoOpen);
    if (patch.agentsDefault !== undefined) changed['agents.default'] = setSetting(db, 'agents.default', patch.agentsDefault);
    if (patch.agentsDisabled !== undefined) changed['agents.disabled'] = setSetting(db, 'agents.disabled', [...new Set(patch.agentsDisabled)]);
    if (patch.agentsFailover !== undefined) changed['agents.failover'] = setSetting(db, 'agents.failover', patch.agentsFailover);
    if (patch.budgetDailyRuns !== undefined) changed['budget.dailyRuns'] = setSetting(db, 'budget.dailyRuns', patch.budgetDailyRuns);
    if (patch.budgetProjectDailyRuns !== undefined) changed['budget.projectDailyRuns'] = setSetting(db, 'budget.projectDailyRuns', patch.budgetProjectDailyRuns);
    // Cambios de apariencia no se auditan (son frecuentes y no afectan a la seguridad).
    const relevant = Object.keys(changed).filter((k) => !k.startsWith('appearance.'));
    if (relevant.length) audit(db, { actor: 'usuario', action: 'settings.update', outcome: 'ok', details: Object.fromEntries(relevant.map((k) => [k, changed[k]])) });
    return readSettings(db);
  });

  // --- Inicio, búsqueda y tareas ---
  app.get('/api/home', async () => homeSummary(db));

  app.get('/api/search', async (req) => {
    const { q, limit } = searchQuery.parse(req.query ?? {});
    return { query: q, results: search(db, q, limit) };
  });

  app.post('/api/tasks/:id/review', async (req) => {
    const { id } = taskParams.parse(req.params);
    const { decision } = reviewBody.parse(req.body ?? {});
    const task = queue.resolveReview(id, decision);
    audit(db, { actor: 'usuario', action: 'task.review', target: id, outcome: 'ok', details: { decision } });
    return { id: task.id, status: task.status };
  });

  app.post('/api/tasks/:id/cancel', async (req) => {
    const { id } = taskParams.parse(req.params);
    const task = queue.requestCancel(id);
    audit(db, { actor: 'usuario', action: 'task.cancel', target: id, outcome: 'ok' });
    return { id: task.id, status: task.status, cancelRequested: task.cancelRequested };
  });

  registerWorkspaceRoutes(app, db, workspace);
  registerAgentRoutes(app, db, deps.cloudDeps ?? (config.env === 'test' ? testCloudDeps : defaultCloudDeps));
  registerMemoryRoutes(app, db, lessonsFile(workspace.attachmentsDir));
  const runner = deps.agentRunner ?? (config.env === 'test' ? null : runAgentCli);
  const workDir = path.join(config.dataDir, 'comercial');
  registerBusinessRoutes(app, db, { runner, workDir, attachmentsDir: workspace.attachmentsDir });
  const finder = new ProspectFinder(db, { dataDir: config.dataDir, workDir, runner, ...deps.finder });
  registerFinderRoutes(app, db, { finder, dataDir: config.dataDir, attachmentsDir: workspace.attachmentsDir });
  app.addHook('onClose', async () => finder.stop());
  if (ownsWorkspace) app.addHook('onClose', async () => workspace.dispose());

  // --- Interfaz (archivos compilados + rutas de la aplicación de una sola página) ---
  app.setNotFoundHandler(async (req, reply) => {
    const route = pathOf(req.url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply.code(404).send({ error: 'No encontrado.' });
    if (route.startsWith('/api/')) return reply.code(404).send({ error: 'No encontrado.' });

    const file = web.get(route);
    if (file) {
      reply.header('cache-control', file.immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      return reply.type(file.type).send(file.body);
    }
    // Rutas de la aplicación (/proyectos, /configuracion…) devuelven index.html; archivos inexistentes, 404.
    if (route.startsWith('/assets/') || /\.[a-z0-9]+$/i.test(route)) return reply.code(404).send({ error: 'No encontrado.' });
    const index = web.index();
    if (!index) {
      return reply
        .code(503)
        .type('text/plain; charset=utf-8')
        .send('La interfaz no está compilada. Ejecuta "npm run build" en C:\\SpookyWorkspace.');
    }
    reply.header('cache-control', 'no-cache');
    return reply.type(index.type).send(index.body);
  });

  return app;
}
