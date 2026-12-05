import { useCallback, useEffect, useState } from 'react';
import { IconClock } from '../../components/icons';
import { EmptyState } from '../../components/ui';
import { api, type Project, type ProjectEvent } from '../../lib/api';

const day = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const time = new Intl.DateTimeFormat('es-PE', { hour: '2-digit', minute: '2-digit' });

/** Historial del proyecto (§31): creación, cambios externos, ejecuciones, ajustes. */
export default function HistoryTab({ project }: { project: Project }) {
  const [events, setEvents] = useState<ProjectEvent[] | null>(null);
  const [more, setMore] = useState(false);

  const load = useCallback(
    async (before?: number) => {
      const r = await api.events(project.id, before);
      setEvents((prev) => (before && prev ? [...prev, ...r.events] : r.events));
      setMore(r.events.length === 50);
    },
    [project.id],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (events === null) return <p className="row-empty">Cargando…</p>;
  if (events.length === 0) {
    return (
      <div className="group">
        <EmptyState icon={<IconClock size={22} />} title="Sin actividad" text="Aquí quedará registrado todo lo que ocurra en el proyecto." />
      </div>
    );
  }

  const groups = new Map<string, ProjectEvent[]>();
  for (const e of events) {
    const key = day.format(new Date(e.at));
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }

  return (
    <>
      {[...groups.entries()].map(([label, list]) => (
        <section key={label} className="section">
          <div className="section-header">
            <h2 className="section-title small" style={{ textTransform: 'capitalize' }}>
              {label}
            </h2>
          </div>
          <div className="group">
            {list.map((e) => {
              const files = Array.isArray(e.details?.['files']) ? (e.details['files'] as string[]) : null;
              return (
                <div key={e.id} className="row">
                  <span className="row-meta mono" style={{ minWidth: 44 }}>
                    {time.format(new Date(e.at))}
                  </span>
                  <div className="row-main">
                    <div>{e.summary}</div>
                    {files && files.length > 1 && <div className="row-subtitle mono">{files.slice(0, 8).join(', ')}{files.length > 8 ? '…' : ''}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {more && (
        <p style={{ marginTop: 16 }}>
          <button type="button" className="btn" onClick={() => void load(events.at(-1)?.id)}>
            Cargar más
          </button>
        </p>
      )}
    </>
  );
}
