import { useState } from 'react';
import { api, type AttentionItem, type HomeSummary } from '../lib/api';
import { timeAgo } from '../lib/format';

interface Props {
  home: HomeSummary | null;
  error: string | null;
  refresh: () => Promise<void>;
}

/** Inicio (§30): tres bloques como en la referencia, solo con datos reales. */
export default function Home({ home, error, refresh }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setActionError(null);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <h1 className="page-title" tabIndex={-1}>
        Resumen de hoy
      </h1>
      {(error || actionError) && (
        <div className="notice" data-tone="danger" role="alert">
          {actionError ?? error}
        </div>
      )}

      <section className="section" aria-labelledby="attention-title">
        <h2 className="section-title" id="attention-title">
          Requiere tu atención
        </h2>
        {!home ? (
          <p className="empty">Cargando…</p>
        ) : home.attention.length === 0 ? (
          <p className="empty">Nada pendiente. Aquí aparecerán aprobaciones, tareas interrumpidas y problemas que necesiten una decisión tuya.</p>
        ) : (
          <ul className="list-box">
            {home.attention.map((item) => (
              <AttentionRow key={item.id} item={item} busy={busy} act={act} />
            ))}
          </ul>
        )}
      </section>

      <section className="section" aria-labelledby="work-title">
        <h2 className="section-title" id="work-title">
          Trabajo en curso
        </h2>
        {!home ? (
          <p className="empty">Cargando…</p>
        ) : home.inProgress.length === 0 ? (
          <p className="empty">
            Ningún agente está trabajando ahora.
            {home.pendingCount > 0 ? ` Hay ${home.pendingCount} ${home.pendingCount === 1 ? 'tarea' : 'tareas'} en espera.` : ''}
          </p>
        ) : (
          <ul className="plain-list">
            {home.inProgress.map((w) => (
              <li key={w.taskId} className="status-item">
                <span className="status-dot" data-state={w.state} aria-hidden="true" />
                <div className="setting-row">
                  <div>
                    <div className="item-title">{w.worker ?? 'Agente'}</div>
                    <div className="item-detail">
                      {w.title}
                      {w.state === 'stopping' ? ' · deteniéndose' : ''}
                    </div>
                  </div>
                  {w.state === 'running' && (
                    <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => act(`cancel-${w.taskId}`, () => api.cancelTask(w.taskId))}>
                      Detener
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {home && home.inProgress.length > 0 && home.pendingCount > 0 && (
          <p className="empty">
            {home.pendingCount} {home.pendingCount === 1 ? 'tarea' : 'tareas'} en espera.
          </p>
        )}
      </section>

      <hr className="section-divider" />

      <section className="section" aria-labelledby="results-title">
        <h2 className="section-title" id="results-title">
          Resultados recientes
        </h2>
        {!home ? (
          <p className="empty">Cargando…</p>
        ) : home.recent.length === 0 ? (
          <p className="empty">Todavía no hay resultados. Aquí verás las tareas terminadas de tus proyectos y agentes.</p>
        ) : (
          <ul className="text-list">
            {home.recent.map((r) => (
              <li key={r.taskId}>
                {r.title}
                <time dateTime={r.finishedAt}>{timeAgo(r.finishedAt)}</time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function AttentionRow({
  item,
  busy,
  act,
}: {
  item: AttentionItem;
  busy: string | null;
  act: (key: string, fn: () => Promise<unknown>) => Promise<void>;
}) {
  const disabled = busy !== null;
  const taskId = item.taskId;
  return (
    <li>
      <div className="item-main">
        <div className="item-title">
          {item.type === 'task_review' && 'Revisar tarea interrumpida: '}
          {item.type === 'task_failed' && 'Tarea fallida: '}
          {item.title}
        </div>
        {item.detail && <div className="item-detail">{item.detail}</div>}
      </div>
      <div className="item-actions">
        {item.type === 'emergency_stop' && (
          <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => act('resume', () => api.resume())}>
            Reanudar
          </button>
        )}
        {item.type === 'task_review' && taskId && (
          <>
            <button
              type="button"
              className="btn btn-sm"
              title="Ya comprobaste que no se completó: volver a intentarlo"
              disabled={disabled}
              onClick={() => act(`retry-${taskId}`, () => api.reviewTask(taskId, 'retry'))}
            >
              Reintentar
            </button>
            <button
              type="button"
              className="btn btn-sm"
              title="Ya comprobaste que sí se completó"
              disabled={disabled}
              onClick={() => act(`done-${taskId}`, () => api.reviewTask(taskId, 'mark_succeeded'))}
            >
              Marcar como hecha
            </button>
            <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => act(`cancel-${taskId}`, () => api.reviewTask(taskId, 'cancel'))}>
              Cancelar
            </button>
          </>
        )}
      </div>
    </li>
  );
}
