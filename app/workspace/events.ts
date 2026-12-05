import { getRows, run, type Db } from '../core/db/database.ts';
import { redact } from '../core/security/audit.ts';

/** Historial de cada proyecto (§31): qué pasó, cuándo, y con qué detalles. */

export interface ProjectEvent {
  id: number;
  at: string;
  type: string;
  summary: string;
  details: Record<string, unknown> | null;
}

export function addEvent(db: Db, projectId: string, type: string, summary: string, details?: Record<string, unknown>): void {
  run(
    db,
    'INSERT INTO project_events (project_id, at, type, summary, details) VALUES (?, ?, ?, ?, ?)',
    projectId,
    new Date().toISOString(),
    type,
    summary.slice(0, 500),
    details ? JSON.stringify(redact(details)) : null,
  );
}

export function listEvents(db: Db, projectId: string, options: { before?: number; limit?: number } = {}): ProjectEvent[] {
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 50)), 200);
  const rows = options.before
    ? getRows<{ id: number; at: string; type: string; summary: string; details: string | null }>(
        db,
        'SELECT id, at, type, summary, details FROM project_events WHERE project_id = ? AND id < ? ORDER BY id DESC LIMIT ?',
        projectId,
        options.before,
        limit,
      )
    : getRows<{ id: number; at: string; type: string; summary: string; details: string | null }>(
        db,
        'SELECT id, at, type, summary, details FROM project_events WHERE project_id = ? ORDER BY id DESC LIMIT ?',
        projectId,
        limit,
      );
  return rows.map((r) => ({ ...r, details: r.details ? (JSON.parse(r.details) as Record<string, unknown>) : null }));
}
