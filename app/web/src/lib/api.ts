/** Cliente de la API local. La sesión viaja en una cookie HttpOnly (el código no ve el token). */

export type Theme = 'system' | 'light' | 'dark' | 'mixed';

export interface Settings {
  theme: Theme;
  sidebarCollapsed: boolean;
  idleShutdownMinutes: number;
  backupsRetention: number;
  maxConcurrency: number;
  projectsDefaultRoot: string;
}

export interface AttentionItem {
  id: string;
  type: 'emergency_stop' | 'task_review' | 'task_failed';
  title: string;
  detail: string | null;
  taskId?: string;
  at: string;
}

export interface WorkItem {
  taskId: string;
  title: string;
  worker: string | null;
  state: 'running' | 'stopping' | 'waiting';
  detail: string | null;
}

export interface HomeSummary {
  attention: AttentionItem[];
  inProgress: WorkItem[];
  pendingCount: number;
  recent: { taskId: string; title: string; finishedAt: string }[];
}

export interface SystemStatus {
  env: string;
  version: string;
  schemaVersion: number;
  startedAt: string;
  uptimeSeconds: number;
  emergencyStop: boolean;
  queue: Record<string, number>;
}

export interface BackupInfo {
  name: string;
  sizeBytes: number;
  createdAt: string;
}

export interface SearchHit {
  entityType: string;
  entityId: string;
  title: string;
  snippet: string;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Estado de la conexión con el servidor, observado por la aplicación. */
export type ConnectionState = 'ok' | 'session-lost' | 'offline';
const listeners = new Set<(s: ConnectionState) => void>();
let connection: ConnectionState = 'ok';

function setConnection(next: ConnectionState): void {
  if (next === connection) return;
  connection = next;
  for (const l of listeners) l(next);
}

export function subscribeConnection(listener: (s: ConnectionState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getConnection(): ConnectionState {
  return connection;
}

async function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    setConnection('offline');
    throw new ApiError(0, 'No se puede conectar con SpookyWorkspace.');
  }
  if (res.status === 401) {
    setConnection('session-lost');
    throw new ApiError(401, 'Sesión no válida.');
  }
  setConnection('ok');
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Error ${res.status}`);
  return data as T;
}

export const api = {
  settings: () => request<Settings>('GET', '/api/settings'),
  updateSettings: (patch: Partial<Pick<Settings, 'theme' | 'sidebarCollapsed' | 'idleShutdownMinutes' | 'backupsRetention'>>) =>
    request<Settings>('PATCH', '/api/settings', patch),
  home: (signal?: AbortSignal) => request<HomeSummary>('GET', '/api/home', undefined, signal),
  status: () => request<SystemStatus>('GET', '/api/system/status'),
  emergencyStop: (reason?: string) => request<{ emergencyStop: boolean }>('POST', '/api/system/emergency-stop', reason ? { reason } : {}),
  resume: () => request<{ emergencyStop: boolean }>('POST', '/api/system/resume', {}),
  shutdown: () => request<{ closing: boolean }>('POST', '/api/system/shutdown', {}),
  backups: () => request<{ backups: BackupInfo[] }>('GET', '/api/system/backups'),
  createBackup: () => request<BackupInfo>('POST', '/api/system/backups', { label: 'manual' }),
  search: (q: string, signal?: AbortSignal) =>
    request<{ query: string; results: SearchHit[] }>('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, signal),
  reviewTask: (id: string, decision: 'retry' | 'cancel' | 'mark_succeeded') =>
    request<{ id: string; status: string }>('POST', `/api/tasks/${encodeURIComponent(id)}/review`, { decision }),
  cancelTask: (id: string) => request<{ id: string; status: string }>('POST', `/api/tasks/${encodeURIComponent(id)}/cancel`, {}),
};
