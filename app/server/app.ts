import { timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import type { AppConfig } from '../core/config.ts';
import { createBackup, listBackups } from '../core/db/backup.ts';
import type { Db } from '../core/db/database.ts';
import { schemaVersion } from '../core/db/migrations.ts';
import { TaskQueue } from '../core/queue/taskQueue.ts';
import { audit } from '../core/security/audit.ts';
import { getSetting } from '../core/settings.ts';
import { isEmergencyStopped, setEmergencyStop } from '../core/system.ts';

export const SESSION_COOKIE = 'sw_session';
export const TOKEN_HEADER = 'x-spooky-token';

export interface AppDeps {
  config: AppConfig;
  db: Db;
  /** Token de sesión local, generado en cada arranque. */
  token: string;
  startedAt?: Date;
}

const PUBLIC_ROUTES = new Set(['/api/health', '/auth/session']);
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

const emergencyBody = z.object({ reason: z.string().trim().max(500).optional() }).strict();
const backupBody = z.object({ label: z.string().trim().max(40).optional() }).strict();

export function buildApp(deps: AppDeps): FastifyInstance {
  const { config, db, token } = deps;
  const startedAt = deps.startedAt ?? new Date();
  const queue = new TaskQueue(db);

  const app = Fastify({
    logger: config.env === 'test' ? false : { level: config.env === 'production' ? 'warn' : 'info' },
    bodyLimit: 1024 * 1024,
  });

  const deny = (req: FastifyRequest, reply: FastifyReply, status: number, message: string) => {
    audit(db, { actor: 'http', action: 'http.denied', target: `${req.method} ${req.url.split('?')[0]}`, outcome: 'denied', details: { status, message } });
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
    const route = req.url.split('?')[0] ?? '';
    if (PUBLIC_ROUTES.has(route)) return;
    const header = req.headers[TOKEN_HEADER];
    const provided = (typeof header === 'string' ? header : undefined) ?? readCookie(req.headers.cookie, SESSION_COOKIE);
    if (!provided || !safeEqual(provided, token)) return deny(req, reply, 401, 'Sesión no válida. Abre SpookyWorkspace desde su acceso directo.');
  });

  app.addHook('onSend', async (req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    if (req.url.startsWith('/api/') || req.url.startsWith('/auth/')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: 'Datos no válidos.', issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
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

  // --- Rutas protegidas ---
  app.get('/', async (_req, reply) =>
    reply
      .type('text/plain; charset=utf-8')
      .send('SpookyWorkspace está en ejecución. La interfaz gráfica se construye en la Fase 2.'),
  );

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

  return app;
}
