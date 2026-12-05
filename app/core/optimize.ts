import { AGENT_INFO, AGENT_IDS } from './ai/agents.ts';
import { createBackup } from './db/backup.ts';
import { getRow, getRows, type Db } from './db/database.ts';
import { audit } from './security/audit.ts';
import { getSetting, setSetting } from './settings.ts';

/**
 * Autooptimización supervisada (§23). Analiza datos reales (ejecuciones de las IA, valoraciones,
 * presupuesto, memoria, tareas y base de datos) y propone mejoras con su evidencia. Solo hace sola
 * lo de bajo riesgo: el mantenimiento de la base (estadísticas, índices de búsqueda y espacio),
 * siempre con una copia previa que sirve de vuelta atrás. Nunca cambia seguridad, permisos,
 * presupuesto ni reglas, ni borra auditorías o registros: eso lo decide el usuario.
 */

export interface Finding {
  id: string;
  area: 'ia' | 'presupuesto' | 'memoria' | 'tareas' | 'base';
  severity: 'info' | 'warning';
  title: string;
  evidence: string;
  suggestion: string;
  /** Acción de bajo riesgo que la app puede ejecutar con un clic. */
  action?: 'db.maintain';
  /** Dónde lo decide el usuario. */
  link?: string;
}

const MIN_SAMPLE = 5;
const FTS_TABLES = ['search_index', 'repo_fts', 'memory_fts'];
const MAINTAIN_EVERY_DAYS = 7;

const ERROR_ADVICE: Record<string, string> = {
  auth: 'Vuelve a iniciar sesión en su herramienta oficial.',
  quota: 'Activa el relevo automático o el modo económico en los proyectos con tareas simples.',
  timeout: 'Divide las tareas largas en pasos más pequeños.',
  network: 'Revisa la conexión a Internet.',
  not_installed: 'Reinstala o actualiza su extensión de VS Code.',
};

export function dbStats(db: Db): { sizeBytes: number; freeBytes: number } {
  const pageSize = getRow<{ page_size: number }>(db, 'PRAGMA page_size')!.page_size;
  const pages = getRow<{ page_count: number }>(db, 'PRAGMA page_count')!.page_count;
  const free = getRow<{ freelist_count: number }>(db, 'PRAGMA freelist_count')!.freelist_count;
  return { sizeBytes: pages * pageSize, freeBytes: free * pageSize };
}

export function analyzeSystem(db: Db, now = new Date()): Finding[] {
  const out: Finding[] = [];
  const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();

  for (const agent of AGENT_IDS) {
    const name = AGENT_INFO[agent].name;
    const runs = getRows<{ status: string; error_kind: string | null; duration_ms: number | null }>(db, "SELECT status, error_kind, duration_ms FROM agent_runs WHERE agent = ? AND started_at >= ? AND status IN ('succeeded', 'failed')", agent, since30);
    const failed = runs.filter((r) => r.status === 'failed');
    if (runs.length >= MIN_SAMPLE && failed.length / runs.length >= 0.3) {
      const kinds = new Map<string, number>();
      for (const f of failed) kinds.set(f.error_kind ?? 'other', (kinds.get(f.error_kind ?? 'other') ?? 0) + 1);
      const [topKind, topCount] = [...kinds].sort((a, b) => b[1] - a[1])[0]!;
      out.push({
        id: `ia-fallos-${agent}`,
        area: 'ia',
        severity: 'warning',
        title: `${name} falla con frecuencia`,
        evidence: `${failed.length} de ${runs.length} respuestas fallaron en 30 días (la causa más común: ${topKind}, ${topCount} veces).`,
        suggestion: ERROR_ADVICE[topKind] ?? 'Revisa el detalle de los errores en Agentes IA.',
        link: '/agentes',
      });
    }
    const durations = runs.filter((r) => r.status === 'succeeded' && r.duration_ms).map((r) => r.duration_ms!).sort((a, b) => a - b);
    if (durations.length >= MIN_SAMPLE) {
      const median = durations[Math.floor(durations.length / 2)]!;
      if (median > 180_000)
        out.push({ id: `ia-lenta-${agent}`, area: 'ia', severity: 'info', title: `${name} responde lento`, evidence: `Mediana de ${Math.round(median / 1000)} s en ${durations.length} respuestas (30 días).`, suggestion: 'Usa el modo económico en proyectos con tareas simples o elige otra IA para ellas.', link: '/agentes' });
    }
    const ratings = getRows<{ rating: number }>(db, "SELECT f.rating FROM message_feedback f JOIN messages m ON m.id = f.message_id WHERE m.author = ? AND f.created_at >= ?", name, since30);
    const bad = ratings.filter((r) => r.rating < 0).length;
    if (ratings.length >= MIN_SAMPLE && bad / ratings.length >= 0.4)
      out.push({ id: `ia-utilidad-${agent}`, area: 'ia', severity: 'warning', title: `Valoras poco útiles las respuestas de ${name}`, evidence: `${bad} de ${ratings.length} valoraciones fueron «No útil» (30 días).`, suggestion: 'Revisa en Agentes IA → Evaluación en qué tipo de tareas falla y asigna esas tareas a otra IA, o crea una habilidad con el procedimiento correcto en Memoria.', link: '/agentes' });
  }

  const since14 = new Date(now.getTime() - 14 * 86_400_000).toISOString();
  const extends14 = getRow<{ n: number }>(db, "SELECT count(*) AS n FROM audit_log WHERE action = 'budget.extend' AND at >= ?", since14)?.n ?? 0;
  if (extends14 >= 3)
    out.push({ id: 'presupuesto-corto', area: 'presupuesto', severity: 'info', title: 'El presupuesto diario se te queda corto', evidence: `Lo ampliaste ${extends14} veces en 14 días.`, suggestion: `Considera subir el presupuesto diario (ahora ${getSetting(db, 'budget.dailyRuns')} respuestas). Es tu decisión: no se cambia solo.`, link: '/agentes' });

  const proposals = getRow<{ n: number }>(db, "SELECT count(*) AS n FROM memories WHERE status = 'proposal'")?.n ?? 0;
  if (proposals >= 10) out.push({ id: 'memoria-propuestas', area: 'memoria', severity: 'info', title: 'Recuerdos propuestos sin revisar', evidence: `${proposals} recuerdos propuestos por las IA esperan tu validación.`, suggestion: 'Valida los útiles y rechaza el resto: solo lo validado se usa en las respuestas.', link: '/memoria' });
  const dupes = getRow<{ n: number }>(db, "SELECT coalesce(sum(c - 1), 0) AS n FROM (SELECT count(*) AS c FROM memories WHERE status = 'validated' GROUP BY lower(trim(content)), coalesce(project_id, '') HAVING c > 1)")?.n ?? 0;
  if (dupes > 0) out.push({ id: 'memoria-duplicados', area: 'memoria', severity: 'info', title: 'Recuerdos repetidos', evidence: `${dupes} ${dupes === 1 ? 'recuerdo validado está repetido' : 'recuerdos validados están repetidos'}.`, suggestion: 'Marca los repetidos como obsoletos en Memoria: ocupan espacio en las instrucciones de la IA.', link: '/memoria' });

  const since7 = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const failedTasks = getRow<{ n: number }>(db, "SELECT count(*) AS n FROM tasks WHERE status = 'failed' AND updated_at >= ?", since7)?.n ?? 0;
  if (failedTasks >= 5) out.push({ id: 'tareas-fallidas', area: 'tareas', severity: 'warning', title: 'Varias tareas fallaron esta semana', evidence: `${failedTasks} tareas fallidas en 7 días.`, suggestion: 'Revisa en Inicio los errores repetidos; si es la misma causa, corrígela antes de reintentar.', link: '/' });

  const { sizeBytes, freeBytes } = dbStats(db);
  const last = getSetting(db, 'maintenance.lastRun');
  const staleDays = last ? (now.getTime() - Date.parse(last)) / 86_400_000 : Infinity;
  if (sizeBytes > 5 * 1024 * 1024 && freeBytes / sizeBytes > 0.2)
    out.push({ id: 'base-espacio', area: 'base', severity: 'info', title: 'La base tiene espacio sin usar', evidence: `${Math.round(freeBytes / 1024 / 1024)} MB libres de ${Math.round(sizeBytes / 1024 / 1024)} MB.`, suggestion: 'El mantenimiento lo recupera (con copia previa).', action: 'db.maintain' });
  else if (staleDays > MAINTAIN_EVERY_DAYS * 2 && sizeBytes > 1024 * 1024)
    out.push({ id: 'base-mantenimiento', area: 'base', severity: 'info', title: 'Mantenimiento de la base pendiente', evidence: last ? `El último fue el ${last.slice(0, 10)}.` : 'Aún no se ha hecho.', suggestion: 'Actualiza estadísticas e índices de búsqueda (con copia previa).', action: 'db.maintain' });
  return out;
}

/**
 * Mantenimiento de bajo riesgo: copia previa (vuelta atrás), estadísticas del planificador,
 * compactación de los índices de búsqueda y, si se pide, recuperación de espacio (VACUUM).
 */
export function maintainDatabase(db: Db, backupsDir: string, options: { vacuum?: boolean; actor?: string; now?: Date } = {}): { backup: string; beforeBytes: number; afterBytes: number; ms: number } {
  const t0 = Date.now();
  const before = dbStats(db).sizeBytes;
  const backup = createBackup(db, backupsDir, { label: 'mantenimiento', retention: getSetting(db, 'backups.retention'), ...(options.now ? { now: options.now } : {}) });
  db.exec('PRAGMA optimize');
  db.exec('ANALYZE');
  for (const t of FTS_TABLES) {
    if (getRow(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", t)) db.exec(`INSERT INTO ${t}(${t}) VALUES('optimize')`);
  }
  if (options.vacuum) db.exec('VACUUM');
  const after = dbStats(db).sizeBytes;
  setSetting(db, 'maintenance.lastRun', (options.now ?? new Date()).toISOString());
  audit(db, { actor: options.actor ?? 'sistema', action: 'db.maintain', outcome: 'ok', details: { backup: backup.name, vacuum: Boolean(options.vacuum), beforeBytes: before, afterBytes: after } });
  return { backup: backup.name, beforeBytes: before, afterBytes: after, ms: Date.now() - t0 };
}

/** Mantenimiento automático semanal, solo si no hay IA trabajando. Devuelve true si lo hizo. */
export function maybeAutoMaintain(db: Db, backupsDir: string, now = new Date()): boolean {
  const last = getSetting(db, 'maintenance.lastRun');
  if (last && now.getTime() - Date.parse(last) < MAINTAIN_EVERY_DAYS * 86_400_000) return false;
  if (getRow(db, "SELECT 1 FROM agent_runs WHERE status = 'running'") || getRow(db, "SELECT 1 FROM tasks WHERE status = 'running'")) return false;
  maintainDatabase(db, backupsDir, { now });
  return true;
}
