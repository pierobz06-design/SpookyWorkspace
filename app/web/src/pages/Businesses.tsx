import { useCallback, useEffect, useState } from 'react';
import { IconBriefcase, IconPlus } from '../components/icons';
import { EmptyState, PageHeader, Sheet } from '../components/ui';
import { api, type Business } from '../lib/api';
import { money } from '../lib/labels';
import { ResearchSheet } from './research/ResearchSheet';

const STATUS: Record<Business['status'], string> = { active: 'Activo', paused: 'En pausa', archived: 'Archivado', closed: 'Cerrado' };

/** Negocios independientes (§40): cada uno con sus objetivos, presupuesto y estrategia. Sin negocios de ejemplo. */
export default function Businesses() {
  const [items, setItems] = useState<Business[] | null>(null);
  const [editing, setEditing] = useState<Partial<Business> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [researching, setResearching] = useState(false);

  const load = useCallback(() => api.businesses().then((r) => setItems(r.businesses), (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!editing?.name?.trim()) return;
    setError(null);
    try {
      const { id, name, description, objectives, strategy, budgetCents, status } = editing;
      await api.saveBusiness({ name, description: description ?? '', objectives: objectives ?? '', strategy: strategy ?? '', budgetCents: budgetCents ?? 0, ...(id ? { status } : {}) }, id);
      setEditing(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title="Negocios"
        subtitle="Cada negocio tiene sus propios objetivos, presupuesto, clientes y proyectos."
        actions={
          <>
            <button type="button" className="btn" onClick={() => setResearching(true)}>
              Investigar una idea
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setEditing({ name: '' })}>
              <IconPlus size={15} />
              Nuevo negocio
            </button>
          </>
        }
      />
      <ResearchSheet open={researching} onClose={() => setResearching(false)} businesses={items ?? []} />
      {error && !editing && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="group">
        {items === null ? (
          <p className="row-empty">Cargando…</p>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<IconBriefcase size={22} />}
            title="Aún no tienes negocios"
            text="Registra tu primer negocio (por ejemplo, tu agencia de desarrollo web) para organizar sus clientes, oportunidades y proyectos por separado."
          >
            <button type="button" className="btn btn-primary" onClick={() => setEditing({ name: '' })}>
              Nuevo negocio
            </button>
          </EmptyState>
        ) : (
          items.map((b) => (
            <button key={b.id} type="button" className="row row-link" style={{ width: '100%', border: 0, background: 'none', textAlign: 'left', font: 'inherit', color: 'inherit' }} onClick={() => setEditing(b)}>
              <span className="row-icon">
                <IconBriefcase size={15} />
              </span>
              <span className="row-main">
                <span className="row-title">
                  {b.name} <span className="tag">{STATUS[b.status]}</span>
                </span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {b.companies} {b.companies === 1 ? 'empresa' : 'empresas'} · {b.openOpportunities} {b.openOpportunities === 1 ? 'oportunidad abierta' : 'oportunidades abiertas'} · {b.projects}{' '}
                  {b.projects === 1 ? 'proyecto' : 'proyectos'}
                  {b.budgetCents ? ` · presupuesto ${money(b.budgetCents, b.currency)}/mes` : ''}
                </span>
                {b.objectives && (
                  <span className="row-subtitle" style={{ display: 'block' }}>
                    Objetivos: {b.objectives}
                  </span>
                )}
              </span>
            </button>
          ))
        )}
      </div>

      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        onSubmit={() => void save()}
        title={editing?.id ? 'Editar negocio' : 'Nuevo negocio'}
        footer={
          <>
            {editing?.id && (
              <button
                type="button"
                className="btn btn-danger"
                style={{ marginRight: 'auto' }}
                onClick={() =>
                  window.confirm('¿Eliminar este negocio? Solo es posible si no tiene empresas, proyectos ni movimientos.') &&
                  void api.deleteBusiness(editing.id!).then(
                    () => (setEditing(null), void load()),
                    (e: Error) => setError(e.message),
                  )
                }
              >
                Eliminar
              </button>
            )}
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              Cancelar
            </button>
            <button type="button" className="btn btn-primary" disabled={!editing?.name?.trim()} onClick={() => void save()}>
              Guardar
            </button>
          </>
        }
      >
        {error && (
          <div className="notice" data-tone="danger" role="alert">
            {error}
          </div>
        )}
        {editing && (
          <>
            <div className="field">
              <label className="field-label" htmlFor="bz-name">
                Nombre
              </label>
              <input id="bz-name" className="input" value={editing.name ?? ''} maxLength={120} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Agencia de desarrollo web" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="bz-desc">
                Descripción
              </label>
              <textarea id="bz-desc" className="textarea" value={editing.description ?? ''} maxLength={2000} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="bz-obj">
                Objetivos
              </label>
              <textarea id="bz-obj" className="textarea" value={editing.objectives ?? ''} maxLength={4000} onChange={(e) => setEditing({ ...editing, objectives: e.target.value })} placeholder="Por ejemplo: conseguir 3 clientes en Arequipa este trimestre" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="bz-str">
                Estrategia
              </label>
              <textarea id="bz-str" className="textarea" value={editing.strategy ?? ''} maxLength={8000} onChange={(e) => setEditing({ ...editing, strategy: e.target.value })} />
            </div>
            <div className="field-row" style={{ marginTop: 16 }}>
              <div className="field" style={{ flex: 1 }}>
                <label className="field-label" htmlFor="bz-budget">
                  Presupuesto mensual (S/)
                </label>
                <input
                  id="bz-budget"
                  className="input"
                  type="number"
                  min={0}
                  step="0.01"
                  value={editing.budgetCents ? editing.budgetCents / 100 : ''}
                  onChange={(e) => setEditing({ ...editing, budgetCents: Math.round(Number(e.target.value || 0) * 100) })}
                />
              </div>
              {editing.id && (
                <div className="field" style={{ flex: 1, marginTop: 0 }}>
                  <label className="field-label" htmlFor="bz-status">
                    Estado
                  </label>
                  <select id="bz-status" className="select" style={{ width: '100%' }} value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as Business['status'] })}>
                    {Object.entries(STATUS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </>
        )}
      </Sheet>
    </>
  );
}
