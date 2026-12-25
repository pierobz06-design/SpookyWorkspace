import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, transaction, type Db } from '../db/database.ts';
import { getSetting } from '../settings.ts';

/**
 * Cola de tareas persistente (§25). Sobrevive a cierres, cortes y reinicios porque
 * todo su estado vive en SQLite.
 *
 * - Idempotencia: cada tarea tiene una clave única; encolar dos veces no la duplica.
 * - Arrendamiento (lease): un trabajador "toma" la tarea por un tiempo; si el proceso
 *   muere, el arrendamiento caduca y la tarea se recupera.
 * - resume_policy:
 *     'retry'  → tarea sin efectos externos: se puede repetir sin riesgo.
 *     'verify' → puede haber dejado efectos (enviar un mensaje, una cotización…):
 *                tras una interrupción pasa a 'needs_review' y una persona decide.
 * - Reintentos limitados con espera exponencial.
 * - Parada de emergencia: mientras esté activa no se entrega ninguna tarea.
 */

export type TaskStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'needs_review';
export type ResumePolicy = 'retry' | 'verify';

export interface Task {
  id: string;
  idempotencyKey: string;
  kind: string;
  payload: unknown;
  status: TaskStatus;
  priority: number;
  resumePolicy: ResumePolicy;
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  cancelRequested: boolean;
  lastError: string | null;
  result: unknown;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface EnqueueInput {
  kind: string;
  payload: unknown;
  idempotencyKey: string;
  priority?: number;
  maxAttempts?: number;
  resumePolicy?: ResumePolicy;
  runAt?: Date;
}

export class TaskQueueError extends Error {
  override name = 'TaskQueueError';
}

/** El trabajador perdió la tarea (caducó su arrendamiento o se canceló): no debe guardar resultados. */
export class LeaseLostError extends TaskQueueError {
  override name = 'LeaseLostError';
}

interface TaskRow {
  id: string;
  idempotency_key: string;
  kind: string;
  payload: string;
  status: TaskStatus;
  priority: number;
  resume_policy: ResumePolicy;
  attempts: number;
  max_attempts: number;
  next_run_at: string;
  lease_owner: string | null;
  lease_expires_at: string | null;
  cancel_requested: number;
  last_error: string | null;
  result: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

function toTask(r: TaskRow): Task {
  return {
    id: r.id,
    idempotencyKey: r.idempotency_key,
    kind: r.kind,
    payload: JSON.parse(r.payload) as unknown,
    status: r.status,
    priority: r.priority,
    resumePolicy: r.resume_policy,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
    nextRunAt: r.next_run_at,
    leaseOwner: r.lease_owner,
    leaseExpiresAt: r.lease_expires_at,
    cancelRequested: r.cancel_requested === 1,
    lastError: r.last_error,
    result: r.result === null ? null : (JSON.parse(r.result) as unknown),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    finishedAt: r.finished_at,
  };
}

const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 15 * 60_000;
const MAX_ERROR_LENGTH = 4_000;

export function backoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

export interface TaskQueueOptions {
  /** Reloj inyectable para pruebas. */
  now?: () => Date;
}

export class TaskQueue {
  readonly #db: Db;
  readonly #now: () => Date;

  constructor(db: Db, options: TaskQueueOptions = {}) {
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
  }

  #iso(offsetMs = 0): string {
    return new Date(this.#now().getTime() + offsetMs).toISOString();
  }

  get(id: string): Task | undefined {
    const row = getRow<TaskRow>(this.#db, 'SELECT * FROM tasks WHERE id = ?', id);
    return row ? toTask(row) : undefined;
  }

  getByKey(idempotencyKey: string): Task | undefined {
    const row = getRow<TaskRow>(this.#db, 'SELECT * FROM tasks WHERE idempotency_key = ?', idempotencyKey);
    return row ? toTask(row) : undefined;
  }

  /** Encola una tarea. Si la clave ya existe devuelve la existente (`created: false`). */
  enqueue(input: EnqueueInput): { task: Task; created: boolean } {
    if (!input.kind || input.kind.length > 100) throw new TaskQueueError('Tipo de tarea no válido.');
    if (!input.idempotencyKey || input.idempotencyKey.length > 200) throw new TaskQueueError('Clave de idempotencia no válida.');
    const maxAttempts = input.maxAttempts ?? 3;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) throw new TaskQueueError('maxAttempts debe estar entre 1 y 20.');

    return transaction(this.#db, () => {
      const existing = this.getByKey(input.idempotencyKey);
      if (existing) {
        if (existing.kind !== input.kind) {
          throw new TaskQueueError(`La clave ${input.idempotencyKey} ya se usó para otra tarea de tipo ${existing.kind}.`);
        }
        return { task: existing, created: false };
      }
      const id = randomUUID();
      const now = this.#iso();
      run(
        this.#db,
        `INSERT INTO tasks (id, idempotency_key, kind, payload, status, priority, resume_policy, max_attempts,
                            next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
        id,
        input.idempotencyKey,
        input.kind,
        JSON.stringify(input.payload ?? null),
        Math.trunc(input.priority ?? 0),
        input.resumePolicy ?? 'retry',
        maxAttempts,
        (input.runAt ?? this.#now()).toISOString(),
        now,
        now,
      );
      return { task: this.get(id)!, created: true };
    });
  }

  /**
   * Entrega la siguiente tarea lista (mayor prioridad, más antigua) y la marca como en curso.
   * BEGIN IMMEDIATE garantiza que dos trabajadores no reciben la misma tarea.
   */
  lease(owner: string, leaseMs = 60_000, kinds?: readonly string[]): Task | undefined {
    if (getSetting(this.#db, 'system.emergencyStop')) return undefined;
    return transaction(this.#db, () => {
      const kindFilter = kinds?.length ? ` AND kind IN (${kinds.map(() => '?').join(', ')})` : '';
      const row = getRow<TaskRow>(
        this.#db,
        `SELECT * FROM tasks WHERE status = 'pending' AND next_run_at <= ? AND cancel_requested = 0${kindFilter}
         ORDER BY priority DESC, created_at ASC LIMIT 1`,
        this.#iso(),
        ...(kinds ?? []),
      );
      if (!row) return undefined;
      run(
        this.#db,
        `UPDATE tasks SET status = 'running', attempts = attempts + 1, lease_owner = ?, lease_expires_at = ?, updated_at = ?
         WHERE id = ?`,
        owner,
        this.#iso(leaseMs),
        this.#iso(),
        row.id,
      );
      return this.get(row.id);
    });
  }

  #assertOwner(id: string, owner: string): TaskRow {
    const row = getRow<TaskRow>(this.#db, 'SELECT * FROM tasks WHERE id = ?', id);
    if (!row) throw new TaskQueueError(`La tarea ${id} no existe.`);
    if (row.status !== 'running' || row.lease_owner !== owner) {
      throw new LeaseLostError(`El trabajador ${owner} ya no tiene asignada la tarea ${id}.`);
    }
    return row;
  }

  /** Renueva el arrendamiento. Devuelve false si se pidió cancelar (el trabajador debe parar). */
  heartbeat(id: string, owner: string, leaseMs = 60_000): { continue: boolean } {
    return transaction(this.#db, () => {
      const row = this.#assertOwner(id, owner);
      run(this.#db, 'UPDATE tasks SET lease_expires_at = ?, updated_at = ? WHERE id = ?', this.#iso(leaseMs), this.#iso(), id);
      const stop = row.cancel_requested === 1 || getSetting(this.#db, 'system.emergencyStop');
      return { continue: !stop };
    });
  }

  complete(id: string, owner: string, result: unknown = null): Task {
    return transaction(this.#db, () => {
      this.#assertOwner(id, owner);
      const now = this.#iso();
      run(
        this.#db,
        `UPDATE tasks SET status = 'succeeded', result = ?, lease_owner = NULL, lease_expires_at = NULL,
                          last_error = NULL, updated_at = ?, finished_at = ? WHERE id = ?`,
        JSON.stringify(result ?? null),
        now,
        now,
        id,
      );
      return this.get(id)!;
    });
  }

  /** Registra un fallo. Si quedan intentos y es reintentable, vuelve a 'pending' con espera exponencial. */
  fail(id: string, owner: string, error: string, options: { retryable?: boolean } = {}): Task {
    return transaction(this.#db, () => {
      const row = this.#assertOwner(id, owner);
      const message = error.slice(0, MAX_ERROR_LENGTH);
      const now = this.#iso();
      const canRetry = (options.retryable ?? true) && row.attempts < row.max_attempts && row.cancel_requested === 0;
      if (canRetry) {
        run(
          this.#db,
          `UPDATE tasks SET status = 'pending', last_error = ?, next_run_at = ?, lease_owner = NULL,
                            lease_expires_at = NULL, updated_at = ? WHERE id = ?`,
          message,
          this.#iso(backoffMs(row.attempts)),
          now,
          id,
        );
      } else {
        const status: TaskStatus = row.cancel_requested === 1 ? 'cancelled' : 'failed';
        run(
          this.#db,
          `UPDATE tasks SET status = ?, last_error = ?, lease_owner = NULL, lease_expires_at = NULL,
                            updated_at = ?, finished_at = ? WHERE id = ?`,
          status,
          message,
          now,
          now,
          id,
        );
      }
      return this.get(id)!;
    });
  }

  /**
   * Devuelve la tarea a la cola para más tarde SIN contarla como fallo (no hay IA disponible,
   * presupuesto alcanzado…). El intento no se descuenta.
   */
  defer(id: string, owner: string, until: Date, note: string): Task {
    return transaction(this.#db, () => {
      this.#assertOwner(id, owner);
      run(
        this.#db,
        `UPDATE tasks SET status = 'pending', attempts = max(0, attempts - 1), next_run_at = ?, last_error = ?,
                          lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?`,
        until.toISOString(),
        note.slice(0, MAX_ERROR_LENGTH),
        this.#iso(),
        id,
      );
      return this.get(id)!;
    });
  }

  /** Pendiente → se cancela ya. En curso → se marca y el trabajador la detiene en su próximo heartbeat. */
  requestCancel(id: string): Task {
    return transaction(this.#db, () => {
      const task = this.get(id);
      if (!task) throw new TaskQueueError(`La tarea ${id} no existe.`);
      const now = this.#iso();
      if (task.status === 'pending' || task.status === 'needs_review') {
        run(this.#db, `UPDATE tasks SET status = 'cancelled', cancel_requested = 1, updated_at = ?, finished_at = ? WHERE id = ?`, now, now, id);
      } else if (task.status === 'running') {
        run(this.#db, 'UPDATE tasks SET cancel_requested = 1, updated_at = ? WHERE id = ?', now, id);
      }
      return this.get(id)!;
    });
  }

  /** El trabajador confirma que se detuvo tras una cancelación. */
  acknowledgeCancel(id: string, owner: string): Task {
    return transaction(this.#db, () => {
      this.#assertOwner(id, owner);
      const now = this.#iso();
      run(
        this.#db,
        `UPDATE tasks SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, updated_at = ?, finished_at = ? WHERE id = ?`,
        now,
        now,
        id,
      );
      return this.get(id)!;
    });
  }

  /**
   * Recupera tareas cuyo trabajador desapareció (cierre, corte, reinicio de Windows).
   * Al arrancar no queda ningún trabajador vivo: con `all` se recuperan aunque no haya caducado su arrendamiento.
   */
  recoverExpired(options: { all?: boolean } = {}): { requeued: string[]; needsReview: string[] } {
    return transaction(this.#db, () => {
      const now = this.#iso();
      const expired = getRows<TaskRow>(this.#db, `SELECT * FROM tasks WHERE status = 'running' AND (? = 1 OR lease_expires_at <= ?)`, options.all ? 1 : 0, now);
      const requeued: string[] = [];
      const needsReview: string[] = [];
      for (const row of expired) {
        if (row.cancel_requested === 1) {
          run(this.#db, `UPDATE tasks SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, updated_at = ?, finished_at = ? WHERE id = ?`, now, now, row.id);
        } else if (row.resume_policy === 'verify') {
          run(
            this.#db,
            `UPDATE tasks SET status = 'needs_review', lease_owner = NULL, lease_expires_at = NULL,
                              last_error = 'Interrumpida: verificar el estado real antes de reanudar', updated_at = ? WHERE id = ?`,
            now,
            row.id,
          );
          needsReview.push(row.id);
        } else if (row.attempts >= row.max_attempts) {
          run(
            this.#db,
            `UPDATE tasks SET status = 'failed', lease_owner = NULL, lease_expires_at = NULL,
                              last_error = 'Interrumpida y sin intentos restantes', updated_at = ?, finished_at = ? WHERE id = ?`,
            now,
            now,
            row.id,
          );
        } else {
          run(this.#db, `UPDATE tasks SET status = 'pending', lease_owner = NULL, lease_expires_at = NULL, next_run_at = ?, updated_at = ? WHERE id = ?`, now, now, row.id);
          requeued.push(row.id);
        }
      }
      return { requeued, needsReview };
    });
  }

  /** Decisión humana sobre una tarea interrumpida que pudo dejar efectos. */
  resolveReview(id: string, decision: 'retry' | 'cancel' | 'mark_succeeded'): Task {
    return transaction(this.#db, () => {
      const task = this.get(id);
      if (!task || task.status !== 'needs_review') throw new TaskQueueError('La tarea no está pendiente de revisión.');
      const now = this.#iso();
      if (decision === 'retry') {
        run(this.#db, `UPDATE tasks SET status = 'pending', next_run_at = ?, updated_at = ?, max_attempts = max(max_attempts, attempts + 1) WHERE id = ?`, now, now, id);
      } else {
        const status: TaskStatus = decision === 'cancel' ? 'cancelled' : 'succeeded';
        run(this.#db, 'UPDATE tasks SET status = ?, updated_at = ?, finished_at = ? WHERE id = ?', status, now, now, id);
      }
      return this.get(id)!;
    });
  }

  /** Guarda un punto de control para reanudar sin repetir trabajo hecho. */
  saveCheckpoint(id: string, owner: string, data: unknown): number {
    return transaction(this.#db, () => {
      this.#assertOwner(id, owner);
      const next = getRow<{ seq: number | null }>(this.#db, 'SELECT max(seq) AS seq FROM task_checkpoints WHERE task_id = ?', id);
      const seq = (next?.seq ?? 0) + 1;
      run(this.#db, 'INSERT INTO task_checkpoints (task_id, seq, data, created_at) VALUES (?, ?, ?, ?)', id, seq, JSON.stringify(data ?? null), this.#iso());
      return seq;
    });
  }

  latestCheckpoint(id: string): { seq: number; data: unknown; createdAt: string } | undefined {
    const row = getRow<{ seq: number; data: string; created_at: string }>(
      this.#db,
      'SELECT seq, data, created_at FROM task_checkpoints WHERE task_id = ? ORDER BY seq DESC LIMIT 1',
      id,
    );
    return row ? { seq: row.seq, data: JSON.parse(row.data) as unknown, createdAt: row.created_at } : undefined;
  }

  list(filter: { status?: TaskStatus; limit?: number; offset?: number } = {}): Task[] {
    const limit = Math.min(Math.max(1, Math.trunc(filter.limit ?? 50)), 200);
    const offset = Math.max(0, Math.trunc(filter.offset ?? 0));
    const rows = filter.status
      ? getRows<TaskRow>(this.#db, 'SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?', filter.status, limit, offset)
      : getRows<TaskRow>(this.#db, 'SELECT * FROM tasks ORDER BY created_at DESC LIMIT ? OFFSET ?', limit, offset);
    return rows.map(toTask);
  }

  counts(): Record<TaskStatus, number> {
    const counts: Record<TaskStatus, number> = { pending: 0, running: 0, succeeded: 0, failed: 0, cancelled: 0, needs_review: 0 };
    for (const r of getRows<{ status: TaskStatus; n: number }>(this.#db, 'SELECT status, count(*) AS n FROM tasks GROUP BY status')) {
      counts[r.status] = r.n;
    }
    return counts;
  }
}
