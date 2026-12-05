import { getRows, run, type Db } from '../db/database.ts';

export type AuditOutcome = 'ok' | 'denied' | 'error';

export interface AuditEntry {
  actor: string;
  action: string;
  target?: string | null;
  outcome: AuditOutcome;
  details?: Record<string, unknown>;
}

export interface AuditRecord {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  outcome: AuditOutcome;
  details: Record<string, unknown> | null;
}

const SENSITIVE_KEY = /token|password|contrase|secret|api[-_]?key|authorization|cookie|credential/i;
const MAX_STRING = 2000;

/** Elimina secretos y recorta textos largos antes de registrar (§53: nada de secretos en registros). */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[profundidad máxima]';
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE_KEY.test(k) ? '[oculto]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

/** Registro de auditoría de solo inserción (la base impide modificarlo o borrarlo). */
export function audit(db: Db, entry: AuditEntry): void {
  run(
    db,
    'INSERT INTO audit_log (at, actor, action, target, outcome, details) VALUES (?, ?, ?, ?, ?, ?)',
    new Date().toISOString(),
    entry.actor,
    entry.action,
    entry.target ?? null,
    entry.outcome,
    entry.details ? JSON.stringify(redact(entry.details)) : null,
  );
}

export function recentAudit(db: Db, limit = 50): AuditRecord[] {
  const safe = Math.min(Math.max(1, Math.trunc(limit)), 500);
  return getRows<Omit<AuditRecord, 'details'> & { details: string | null }>(
    db,
    'SELECT id, at, actor, action, target, outcome, details FROM audit_log ORDER BY id DESC LIMIT ?',
    safe,
  ).map((r) => ({ ...r, details: r.details ? (JSON.parse(r.details) as Record<string, unknown>) : null }));
}
