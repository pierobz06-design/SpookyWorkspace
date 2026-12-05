import { useCallback, useEffect, useState } from 'react';
import { SectionHeader, Sheet } from '../../components/ui';
import { api, type NightJob, type NightReport, type Project } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { navigate } from '../../lib/router';
import { CloudRuns, SendToCloud } from './CloudWork';

const RUN_STATUS: Record<string, string> = { succeeded: 'Terminada', needs_review: 'Espera tu decisión', failed: 'Con error', cancelled: 'Cancelada', pending: 'En cola', running: 'Trabajando' };

/**
 * Trabajo nocturno (§50): objetivos por proyecto que la IA avanza en el horario permitido,
 * con el modo de supervisión del proyecto. Desactivado por defecto.
 */
export function NightWork() {
  const [data, setData] = useState<{ enabled: boolean; window: { from: number; to: number }; jobs: NightJob[]; report: NightReport } | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [editing, setEditing] = useState<Partial<NightJob> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cloudJob, setCloudJob] = useState<NightJob | null>(null);
  const [cloudKey, setCloudKey] = useState(0);

  const load = useCallback(() => api.autonomy().then(setData, (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
    api.projects('active').then((r) => setProjects(r.projects), () => undefined);
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  if (!data) return null;
  const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

  return (
    <section aria-label="Trabajo nocturno">
      <SectionHeader id="trabajo-nocturno" title="Trabajo nocturno" />
      {error && !editing && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="group">
        <div className="row">
          <span className="row-main">
            <span className="row-title">Trabajar mientras no estás</span>
            <span className="row-subtitle" style={{ display: 'block' }}>
              Entre {hour(data.window.from)} y {hour(data.window.to)}, la IA avanza tus objetivos con el modo de supervisión de cada proyecto (en «Supervisado» solo propone). Se detiene por presupuesto, cuota, horario, parada de emergencia o
              errores repetidos. La PC debe quedar encendida.
            </span>
          </span>
          <input type="checkbox" role="switch" className="switch" aria-label="Activar trabajo nocturno" checked={data.enabled} onChange={(e) => void act(() => api.saveAutonomy(e.target.checked, data.window))} />
        </div>
        <div className="row">
          <span className="row-main">
            <span className="row-title">Horario</span>
          </span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input className="input" aria-label="Desde la hora" type="number" min={0} max={23} style={{ width: 70 }} value={data.window.from} onChange={(e) => void act(() => api.saveAutonomy(data.enabled, { ...data.window, from: Number(e.target.value) }))} />
            a
            <input className="input" aria-label="Hasta la hora" type="number" min={0} max={23} style={{ width: 70 }} value={data.window.to} onChange={(e) => void act(() => api.saveAutonomy(data.enabled, { ...data.window, to: Number(e.target.value) }))} />
          </span>
        </div>
        {data.jobs.map((j) => (
          <button key={j.id} type="button" className="row row-link crm-row" onClick={() => setEditing(j)}>
            <span className="row-main">
              <span className="row-title">
                {j.title} <span className="tag">{j.status === 'active' ? 'Activa' : 'En pausa'}</span>
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                {j.projectName} · hasta {j.maxRunsPerNight} {j.maxRunsPerNight === 1 ? 'vez' : 'veces'} por noche
                {j.lastRunAt ? ` · última: ${formatDateTime(j.lastRunAt)}` : ''}
                {j.pausedReason ? ` · ${j.pausedReason}` : ''}
              </span>
            </span>
          </button>
        ))}
        <div className="row">
          <span className="row-main">
            <span className="row-subtitle">{projects.length ? 'Ejemplos: «ejecuta las pruebas y corrige fallos menores», «investiga 5 competidores y resume», «revisa dependencias desactualizadas».' : 'Crea primero un proyecto.'}</span>
          </span>
          <button type="button" className="btn btn-sm" disabled={!projects.length} onClick={() => setEditing({ projectId: projects[0]?.id ?? '', title: '', instructions: '', agent: 'auto', maxRunsPerNight: 1 })}>
            Añadir objetivo
          </button>
        </div>
      </div>

      {data.report.runs.length > 0 && (
        <>
          <SectionHeader id="informe-nocturno" title="Informe de la última noche" />
          <div className="group">
            {data.report.runs.map((r, i) => (
              <button key={i} type="button" className="row row-link crm-row" onClick={() => navigate(`/proyectos/${r.projectId}`)}>
                <span className="row-main">
                  <span className="row-title">
                    {r.jobTitle} <span className="tag">{RUN_STATUS[r.status] ?? r.status}</span>
                  </span>
                  <span className="row-subtitle" style={{ display: 'block' }}>
                    {r.projectName} · {formatDateTime(r.startedAt)}
                    {r.error ? ` · ${r.error}` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <CloudRuns refreshKey={cloudKey} />
      <SendToCloud job={cloudJob} onClose={() => setCloudJob(null)} onSent={() => setCloudKey((k) => k + 1)} />

      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.id ? 'Editar objetivo nocturno' : 'Nuevo objetivo nocturno'}
        footer={
          <>
            {editing?.id && (
              <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={() => void act(() => api.deleteNightJob(editing.id!)).then((ok) => ok && setEditing(null))}>
                Eliminar
              </button>
            )}
            {editing?.id && (
              <button
                type="button"
                className="btn"
                title="Con la PC apagada: el agente oficial del proveedor trabaja sobre tu repositorio de GitHub"
                onClick={() => {
                  const job = data.jobs.find((j) => j.id === editing.id) ?? null;
                  setEditing(null);
                  setCloudJob(job);
                }}
              >
                Enviar a la nube
              </button>
            )}
            {editing?.id && (
              <button type="button" className="btn" onClick={() => void act(() => api.saveNightJob({ status: editing.status === 'active' ? 'paused' : 'active' }, editing.id)).then((ok) => ok && setEditing(null))}>
                {editing.status === 'active' ? 'Pausar' : 'Reactivar'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!editing?.title?.trim() || (editing.instructions?.trim().length ?? 0) < 10}
              onClick={() =>
                editing &&
                void act(() =>
                  editing.id
                    ? api.saveNightJob({ title: editing.title!, instructions: editing.instructions!, agent: editing.agent!, maxRunsPerNight: editing.maxRunsPerNight! }, editing.id)
                    : api.saveNightJob({ projectId: editing.projectId!, title: editing.title!, instructions: editing.instructions!, agent: editing.agent!, maxRunsPerNight: editing.maxRunsPerNight! }),
                ).then((ok) => ok && setEditing(null))
              }
            >
              Guardar
            </button>
          </>
        }
      >
        {error && editing && (
          <div className="notice" data-tone="danger" role="alert">
            {error}
          </div>
        )}
        {editing && (
          <>
            {!editing.id && (
              <div className="field">
                <label className="field-label" htmlFor="nj-project">
                  Proyecto
                </label>
                <select id="nj-project" className="select" style={{ width: '100%' }} value={editing.projectId} onChange={(e) => setEditing({ ...editing, projectId: e.target.value })}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="field">
              <label className="field-label" htmlFor="nj-title">
                Título
              </label>
              <input id="nj-title" className="input" maxLength={120} value={editing.title ?? ''} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="nj-instr">
                Objetivo (qué debe lograr y cuándo detenerse)
              </label>
              <textarea id="nj-instr" className="textarea" maxLength={8000} value={editing.instructions ?? ''} onChange={(e) => setEditing({ ...editing, instructions: e.target.value })} />
            </div>
            <div className="field-row" style={{ marginTop: 12 }}>
              <select className="select" aria-label="IA" value={editing.agent} onChange={(e) => setEditing({ ...editing, agent: e.target.value as NightJob['agent'] })}>
                <option value="auto">Automática</option>
                <option value="claude">Claude</option>
                <option value="codex">Codex</option>
                <option value="gemini">Gemini</option>
              </select>
              <input className="input" aria-label="Veces por noche" type="number" min={1} max={10} style={{ width: 90 }} value={editing.maxRunsPerNight ?? 1} onChange={(e) => setEditing({ ...editing, maxRunsPerNight: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })} />
              <span className="muted small">veces por noche como máximo</span>
            </div>
          </>
        )}
      </Sheet>
    </section>
  );
}
