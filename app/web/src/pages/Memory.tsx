import { useCallback, useEffect, useState } from 'react';
import { IconDatabase, IconSparkle } from '../components/icons';
import { EmptyState, PageHeader, SectionHeader } from '../components/ui';
import { api, type Lessons, type Memory, type MemoryKind, type Project, type Skill } from '../lib/api';
import { timeAgo } from '../lib/format';

type Tab = 'validated' | 'review' | 'archive' | 'skills' | 'lessons';
const TAB_STATUS: Record<Exclude<Tab, 'skills' | 'lessons'>, string> = {
  validated: 'validated',
  review: 'proposal,observation,hypothesis',
  archive: 'obsolete,rejected',
};
const KIND_LABEL: Record<MemoryKind, string> = {
  preference: 'Preferencia',
  technical: 'Técnico',
  project: 'Proyecto',
  business: 'Negocio',
  skill_note: 'Nota de habilidad',
};
const STATUS_LABEL: Record<string, string> = {
  validated: 'Validado',
  proposal: 'Propuesta',
  observation: 'Observación',
  hypothesis: 'Hipótesis',
  obsolete: 'Obsoleto',
  rejected: 'Rechazado',
};

/**
 * Memoria (§20–22): lo que SpookyWorkspace sabe de ti y de tus proyectos. Las IA solo proponen;
 * tú validas. Nada de esto reentrena a los modelos: se entrega como contexto cuando es relevante.
 */
export default function MemoryPage() {
  const [tab, setTab] = useState<Tab>('validated');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Memory[] | null>(null);
  const [counts, setCounts] = useState<{ review: number }>({ review: 0 });
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [similar, setSimilar] = useState<{ id: string; items: Memory[] } | null>(null);
  const [draft, setDraft] = useState<{ content: string; kind: MemoryKind; scope: string }>({ content: '', kind: 'preference', scope: 'global' });

  const load = useCallback(async () => {
    if (tab === 'skills' || tab === 'lessons') return;
    try {
      const [list, review] = await Promise.all([api.memories(TAB_STATUS[tab], q.trim() || undefined), api.memories(TAB_STATUS.review)]);
      setItems(list.memories);
      setCounts({ review: review.memories.length });
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [tab, q]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), q ? 200 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);

  useEffect(() => {
    api.projects('active').then((r) => setProjects(r.projects), () => undefined);
  }, []);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const validate = async (m: Memory, force = false) => {
    if (!force) {
      const r = await api.similarMemories(m.id);
      if (r.similar.length) {
        setSimilar({ id: m.id, items: r.similar });
        return;
      }
    }
    setSimilar(null);
    await act(() => api.updateMemory(m.id, { status: 'validated', confidence: m.confidence === 'baja' ? 'media' : m.confidence }));
  };

  const create = () =>
    act(async () => {
      await api.createMemory({
        scope: draft.scope === 'global' ? 'global' : 'project',
        ...(draft.scope !== 'global' ? { projectId: draft.scope } : {}),
        kind: draft.kind,
        content: draft.content,
      });
      setDraft({ ...draft, content: '' });
    });

  return (
    <>
      <PageHeader
        title="Memoria"
        subtitle="Lo que tus IA saben de ti y de tus proyectos. Ellas solo proponen; tú decides qué se recuerda."
        actions={
          <a className="btn" href="/api/memories-export" download>
            Exportar
          </a>
        }
      />
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}

      <div className="tabs-bar">
        <div className="segmented" role="tablist" aria-label="Secciones de memoria">
          {(
            [
              ['validated', 'Validados'],
              ['review', `Por revisar${counts.review ? ` (${counts.review})` : ''}`],
              ['archive', 'Archivo'],
              ['skills', 'Habilidades'],
              ['lessons', 'Lecciones'],
            ] as [Tab, string][]
          ).map(([t, label]) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
              {label}
            </button>
          ))}
        </div>
        {tab !== 'skills' && tab !== 'lessons' && <input className="input input-search" type="search" placeholder="Buscar en la memoria" aria-label="Buscar en la memoria" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>

      {tab === 'skills' ? (
        <Skills />
      ) : tab === 'lessons' ? (
        <LessonsPanel />
      ) : (
        <>
          {tab === 'validated' && (
            <section className="section" aria-labelledby="mem-new">
              <SectionHeader title="Añadir un recuerdo" id="mem-new" note="Nunca escribas contraseñas ni claves: se rechazan" />
              <div className="group" style={{ padding: 16 }}>
                <textarea
                  className="textarea"
                  aria-label="Recuerdo"
                  placeholder="Por ejemplo: Prefiero explicaciones paso a paso con ejemplos en soles peruanos."
                  maxLength={2000}
                  value={draft.content}
                  onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                />
                <div className="toolbar" style={{ marginTop: 10, justifyContent: 'space-between' }}>
                  <span className="toolbar">
                    <select className="select" aria-label="Tipo" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as MemoryKind })}>
                      {(Object.keys(KIND_LABEL) as MemoryKind[]).map((k) => (
                        <option key={k} value={k}>
                          {KIND_LABEL[k]}
                        </option>
                      ))}
                    </select>
                    <select className="select" aria-label="Ámbito" value={draft.scope} onChange={(e) => setDraft({ ...draft, scope: e.target.value })}>
                      <option value="global">General (todos los proyectos)</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          Solo en «{p.name}»
                        </option>
                      ))}
                    </select>
                  </span>
                  <button type="button" className="btn btn-primary" disabled={draft.content.trim().length < 3} onClick={() => void create()}>
                    Guardar recuerdo
                  </button>
                </div>
              </div>
            </section>
          )}

          <section className="section">
            <div className="group">
              {items === null ? (
                <p className="row-empty">Cargando…</p>
              ) : items.length === 0 ? (
                <EmptyState
                  icon={<IconDatabase size={22} />}
                  title={tab === 'review' ? 'Nada por revisar' : tab === 'archive' ? 'Archivo vacío' : q ? 'Sin coincidencias' : 'Aún no hay recuerdos'}
                  text={
                    tab === 'review'
                      ? 'Cuando una IA proponga recordar algo, o guardes una respuesta en memoria, aparecerá aquí para que lo valides.'
                      : 'Los recuerdos validados se entregan a las IA cuando son relevantes, sin que tengas que repetirlo.'
                  }
                />
              ) : (
                items.map((m) => (
                  <div key={m.id}>
                    <div className="row">
                      <div className="row-main">
                        {editing?.id === m.id ? (
                          <textarea className="textarea" aria-label="Editar recuerdo" value={editing.text} maxLength={2000} onChange={(e) => setEditing({ id: m.id, text: e.target.value })} />
                        ) : (
                          <div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
                        )}
                        <div className="row-subtitle">
                          <span className="tag">{STATUS_LABEL[m.status]}</span> {KIND_LABEL[m.kind]} · {m.scope === 'global' ? 'General' : `Proyecto «${m.projectName ?? '—'}»`} · origen:{' '}
                          {m.source === 'agent' ? (m.sourceAgent ?? 'IA') : m.source === 'user' ? 'tú' : 'sistema'} · confianza {m.confidence} · v{m.version} · {timeAgo(m.updatedAt)}
                          {m.lastUsedAt ? ` · usado ${timeAgo(m.lastUsedAt)}` : ''}
                          {m.validUntil ? ` · vigente hasta ${new Date(m.validUntil).toLocaleDateString('es-PE')}` : ''}
                        </div>
                        {m.evidence && <div className="row-subtitle">Evidencia: {m.evidence}</div>}
                      </div>
                      <div className="row-actions">
                        {editing?.id === m.id ? (
                          <>
                            <button type="button" className="btn btn-sm" onClick={() => setEditing(null)}>
                              Cancelar
                            </button>
                            <button type="button" className="btn btn-sm btn-primary" onClick={() => void act(() => api.updateMemory(m.id, { content: editing.text })).then(() => setEditing(null))}>
                              Guardar
                            </button>
                          </>
                        ) : (
                          <>
                            {m.status !== 'validated' && (
                              <button type="button" className="btn btn-sm btn-primary" onClick={() => void validate(m)}>
                                Validar
                              </button>
                            )}
                            {(m.status === 'proposal' || m.status === 'observation' || m.status === 'hypothesis') && (
                              <button type="button" className="btn btn-sm" onClick={() => void act(() => api.updateMemory(m.id, { status: 'rejected' }))}>
                                Rechazar
                              </button>
                            )}
                            {m.status === 'validated' && (
                              <button type="button" className="btn btn-sm" onClick={() => void act(() => api.updateMemory(m.id, { status: 'obsolete' }))}>
                                Obsoleto
                              </button>
                            )}
                            {m.scope === 'project' && m.status === 'validated' && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                title="Solo si no contiene datos privados del proyecto o del cliente"
                                onClick={() => {
                                  if (window.confirm('¿Compartir este recuerdo con todos los proyectos? Hazlo solo si no contiene datos privados del cliente o del proyecto.')) void act(() => api.updateMemory(m.id, { scope: 'global' }));
                                }}
                              >
                                Hacer general
                              </button>
                            )}
                            <button type="button" className="btn btn-sm" onClick={() => setEditing({ id: m.id, text: m.content })}>
                              Editar
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => {
                                if (window.confirm('¿Eliminar este recuerdo definitivamente?')) void act(() => api.deleteMemory(m.id));
                              }}
                            >
                              Eliminar
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {similar?.id === m.id && (
                      <div className="row" style={{ background: 'var(--surface-2)' }}>
                        <div className="row-main">
                          <div className="row-title">Posible duplicado o contradicción con lo que ya sabes:</div>
                          {similar.items.map((s) => (
                            <div key={s.id} className="row-subtitle">
                              • {s.content}
                            </div>
                          ))}
                        </div>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void Promise.all(similar.items.map((s) => api.updateMemory(s.id, { status: 'obsolete' }))).then(() => validate(m, true))}
                          >
                            Validar y marcar los anteriores como obsoletos
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => void validate(m, true)}>
                            Validar igualmente
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}
    </>
  );
}

/** Qué falló en trabajos anteriores: un archivo corto que las IA leen al empezar cada proyecto. */
function LessonsPanel() {
  const [text, setText] = useState<string | null>(null);
  const [limits, setLimits] = useState({ max: 15, maxChars: 160 });
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const show = (r: Lessons) => {
    setText(r.lessons.join('\n'));
    setLimits({ max: r.max, maxChars: r.maxChars });
  };
  useEffect(() => {
    api.lessons().then(show, (e: Error) => setMessage({ tone: 'danger', text: e.message }));
  }, []);
  const save = async () => {
    const lines = (text ?? '').split('\n').filter((l) => l.trim());
    try {
      const r = await api.saveLessons(lines);
      show(r);
      const lost = lines.length - r.lessons.length;
      setMessage({ tone: 'ok', text: lost ? `Guardado. ${lost} líneas no entraron: repetidas, muy cortas, con datos privados o por encima del máximo.` : 'Lecciones guardadas.' });
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message });
    }
  };
  return (
    <section className="section" aria-labelledby="lessons-title">
      <SectionHeader title="Lecciones de trabajos anteriores" id="lessons-title" note={`Una por línea. Máximo ${limits.max} de ${limits.maxChars} caracteres: al llenarse salen las más antiguas`} />
      {message && (
        <div className="notice" data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}
      <div className="group" style={{ padding: 16 }}>
        <p className="row-subtitle" style={{ marginTop: 0 }}>
          Cuando hay que corregir algo en un proyecto, se anota aquí qué falló. Las IA lo leen al empezar el siguiente. No escribas nombres de clientes ni claves.
        </p>
        <textarea className="textarea" aria-label="Lecciones" rows={12} value={text ?? ''} disabled={text === null} placeholder="Aún no hay lecciones." onChange={(e) => setText(e.target.value)} />
        <div className="toolbar" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" disabled={text === null} onClick={() => void save()}>
            Guardar lecciones
          </button>
        </div>
      </div>
    </section>
  );
}

function Skills() {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const empty = { name: '', goal: '', triggerWords: '', procedure: '', constraints: '', evidence: '' };
  const [draft, setDraft] = useState(empty);

  const load = useCallback(() => api.skills().then((r) => setSkills(r.skills), (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const field = (key: keyof typeof empty, label: string, area = false, placeholder = '') => (
    <div className="field">
      <label className="field-label" htmlFor={`sk-${key}`}>
        {label}
      </label>
      {area ? (
        <textarea id={`sk-${key}`} className="textarea" value={draft[key]} placeholder={placeholder} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
      ) : (
        <input id={`sk-${key}`} className="input" value={draft[key]} placeholder={placeholder} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
      )}
    </div>
  );

  return (
    <>
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <section className="section">
        <div className="group">
          {skills === null ? (
            <p className="row-empty">Cargando…</p>
          ) : skills.length === 0 ? (
            <EmptyState
              icon={<IconSparkle size={22} />}
              title="Sin habilidades todavía"
              text="Una habilidad es un procedimiento que ya te funcionó (por ejemplo, cómo cotizas una web). Cuando una petición menciona sus palabras de activación, las IA lo siguen. Solo se activa con evidencia."
            />
          ) : (
            skills.map((s) => (
              <div key={s.id} className="row">
                <div className="row-main">
                  <div className="row-title">
                    {s.name} <span className="tag">{s.status === 'active' ? 'Activa' : s.status === 'draft' ? 'Borrador' : 'Retirada'}</span>
                  </div>
                  <div className="row-subtitle">
                    {s.goal} · se activa con: {s.triggerWords} · v{s.version}
                  </div>
                  {s.evidence && <div className="row-subtitle">Evidencia: {s.evidence}</div>}
                </div>
                <div className="row-actions">
                  {s.status !== 'active' && (
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void act(() => api.skillStatus(s.id, 'active'))}>
                      Activar
                    </button>
                  )}
                  {s.status === 'active' && (
                    <button type="button" className="btn btn-sm" onClick={() => void act(() => api.skillStatus(s.id, 'retired'))}>
                      Retirar
                    </button>
                  )}
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => window.confirm(`¿Eliminar la habilidad «${s.name}»?`) && void act(() => api.deleteSkill(s.id))}>
                    Eliminar
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
      <section className="section" aria-labelledby="sk-new">
        <SectionHeader title="Nueva habilidad" id="sk-new" note="Queda en borrador hasta que la actives con evidencia" />
        <div className="group" style={{ padding: 16 }}>
          {field('name', 'Nombre', false, 'Cotización de página web')}
          {field('goal', 'Objetivo', false, 'Preparar cotizaciones realistas para webs de negocios locales')}
          {field('triggerWords', 'Palabras de activación (separadas por comas)', false, 'cotización, cotizar, presupuesto')}
          {field('procedure', 'Procedimiento', true, '1. … 2. … 3. …')}
          {field('constraints', 'Restricciones (opcional)', true)}
          {field('evidence', 'Evidencia de que funciona (necesaria para activarla)', true, 'Por ejemplo: usada en 3 cotizaciones aceptadas')}
          <div className="toolbar" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!draft.name.trim() || !draft.goal.trim() || !draft.triggerWords.trim() || draft.procedure.trim().length < 10}
              onClick={() => void act(() => api.saveSkill(draft)).then(() => setDraft(empty))}
            >
              Guardar habilidad
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
