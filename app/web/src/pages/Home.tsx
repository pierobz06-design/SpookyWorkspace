import { useState } from 'react';
import { IconCheck, IconClock, IconSparkle } from '../components/icons';
import { EmptyState, PageHeader, SectionHeader, StatusDot } from '../components/ui';
import { api, type AttentionItem, type HomeSummary } from '../lib/api';
import { timeAgo } from '../lib/format';
import { navigate } from '../lib/router';

interface Props {
  home: HomeSummary | null;
  error: string | null;
  refresh: () => Promise<void>;
}

const today = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long' });

/** Inicio (§30): los tres bloques de la referencia, solo con datos reales. */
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

  const date = today.format(new Date());

  return (
    <>
      <PageHeader title="Resumen de hoy" subtitle={date.charAt(0).toUpperCase() + date.slice(1)} />
      {(error || actionError) && (
        <div className="notice" data-tone="danger" role="alert">
          {actionError ?? error}
        </div>
      )}

      <section className="section" aria-labelledby="attention-title">
        <SectionHeader title="Requiere tu atención" id="attention-title" />
        <div className="group">
          {!home ? (
            <p className="row-empty">Cargando…</p>
          ) : home.attention.length === 0 ? (
            <EmptyState icon={<IconCheck size={22} />} title="Todo al día" text="Aquí aparecerán aprobaciones, tareas interrumpidas y problemas que necesiten una decisión tuya." />
          ) : (
            home.attention.map((item) => <AttentionRow key={item.id} item={item} busy={busy} act={act} />)
          )}
        </div>
      </section>

      <section className="section" aria-labelledby="work-title">
        <SectionHeader
          title="Trabajo en curso"
          id="work-title"
          note={home && home.pendingCount > 0 ? `${home.pendingCount} ${home.pendingCount === 1 ? 'tarea' : 'tareas'} en espera de un agente` : undefined}
        />
        <div className="group">
          {!home ? (
            <p className="row-empty">Cargando…</p>
          ) : home.inProgress.length === 0 ? (
            <EmptyState
              icon={<IconClock size={22} />}
              title="Nada en ejecución"
              text={
                home.pendingCount > 0
                  ? 'Las tareas en espera se procesarán cuando haya un agente de IA conectado.'
                  : 'Cuando un agente o un comando de tus proyectos esté trabajando, lo verás aquí.'
              }
            />
          ) : (
            home.inProgress.map((w) => (
              <div key={w.taskId} className="row">
                <StatusDot state={w.state} />
                <div
                  className="row-main"
                  role={w.projectId ? 'link' : undefined}
                  tabIndex={w.projectId ? 0 : undefined}
                  style={{ cursor: w.projectId ? 'pointer' : undefined }}
                  onClick={() => w.projectId && navigate(`/proyectos/${w.projectId}${w.kind === 'command' ? '?tab=ejecucion' : ''}`)}
                  onKeyDown={(e) => e.key === 'Enter' && w.projectId && navigate(`/proyectos/${w.projectId}`)}
                >
                  <div className="row-title">{w.worker ?? 'Agente'}</div>
                  <div className="row-subtitle">
                    {w.kind === 'command' ? <code>{w.title}</code> : w.title}
                    {w.state === 'stopping' ? ' · deteniéndose' : ''}
                  </div>
                </div>
                {w.state === 'running' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy !== null}
                    onClick={() => act(`stop-${w.taskId}`, () => (w.kind === 'command' ? api.stopRun(w.taskId) : api.cancelTask(w.taskId)))}
                  >
                    Detener
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      <section className="section" aria-labelledby="results-title">
        <SectionHeader title="Resultados recientes" id="results-title" />
        <div className="group">
          {!home ? (
            <p className="row-empty">Cargando…</p>
          ) : home.recent.length === 0 ? (
            <EmptyState icon={<IconSparkle size={22} />} title="Sin resultados todavía" text="Aquí verás las tareas terminadas de tus proyectos y agentes." />
          ) : (
            home.recent.map((r) => (
              <div key={r.taskId} className="row">
                <div className="row-main">
                  <div className="row-title">{r.title}</div>
                </div>
                <time className="row-meta" dateTime={r.finishedAt}>
                  {timeAgo(r.finishedAt)}
                </time>
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
}

function AttentionRow({ item, busy, act }: { item: AttentionItem; busy: string | null; act: (key: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const disabled = busy !== null;
  const taskId = item.taskId;
  return (
    <div className="row">
      <StatusDot state={item.type === 'task_failed' ? 'failed' : 'waiting'} />
      <div className="row-main">
        <div className="row-title">
          {item.type === 'task_review' && 'Revisar tarea interrumpida: '}
          {item.type === 'task_failed' && 'Tarea fallida: '}
          {item.title}
        </div>
        {item.detail && <div className="row-subtitle">{item.detail}</div>}
      </div>
      <div className="row-actions">
        {item.type === 'follow_up' && item.activityId !== undefined && (
          <>
            <button type="button" className="btn btn-sm" onClick={() => navigate(item.opportunityId ? `/clientes?oportunidad=${item.opportunityId}` : `/clientes?empresa=${item.companyId}`)}>
              Abrir
            </button>
            <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => act(`done-${item.activityId}`, () => api.completeActivity(item.activityId!))}>
              Hecho
            </button>
          </>
        )}
        {item.type === 'finance_overdue' && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/finanzas')}>
            Ver en Finanzas
          </button>
        )}
        {item.type === 'academic_due' && item.projectId && (
          <button type="button" className="btn btn-sm" onClick={() => navigate(`/proyectos/${item.projectId}`)}>
            Abrir proyecto
          </button>
        )}
        {item.type === 'cloud_result' && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/agentes')}>
            Ver trabajo en la nube
          </button>
        )}
        {item.type === 'night_report' && (
          <button type="button" className="btn btn-sm" onClick={() => navigate('/agentes')}>
            Ver trabajo nocturno
          </button>
        )}
        {item.type === 'budget_exceeded' && (
          <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => act('budget', () => api.extendBudget(20))}>
            Ampliar hoy (+20)
          </button>
        )}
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
    </div>
  );
}
