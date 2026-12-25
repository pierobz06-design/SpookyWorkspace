import { useCallback, useEffect, useState } from 'react';
import { IconPlus, IconUsers } from '../components/icons';
import { EmptyState, PageHeader, Sheet, StatusDot } from '../components/ui';
import { api, type Activity, type Business, type Company, type Contact, type Opportunity, type Stage } from '../lib/api';
import { timeAgo } from '../lib/format';
import { CONSENT_LABELS, money, STAGE_LABELS } from '../lib/labels';
import { useSearch } from '../lib/router';
import { CommercialFlow } from './clients/CommercialFlow';
import { Conversation } from './clients/Conversation';
import { Finder } from './clients/Finder';
import { PolicySheet } from './clients/PolicySheet';

const STAGES = Object.keys(STAGE_LABELS) as Stage[];
const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
const stageState = (s: Stage) => (s === 'rejected' ? 'failed' : s === 'accepted' || s === 'active_client' ? 'succeeded' : 'waiting');

/** CRM propio (§43): listas compactas, sin embudos decorativos. Base inicial vacía. */
export default function Clients() {
  const search = useSearch();
  const [tab, setTab] = useState<'opps' | 'companies' | 'finder'>('opps');
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [opps, setOpps] = useState<Opportunity[] | null>(null);
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [openOpp, setOpenOpp] = useState<string | null>(search.get('oportunidad'));
  const [openCompany, setOpenCompany] = useState<string | null>(search.get('empresa'));
  const [creating, setCreating] = useState<'company' | 'opp' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  /** Cambia al cerrar la política: la conversación abierta vuelve a cargar su estado. */
  const [policyVersion, setPolicyVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      const [o, c] = await Promise.all([api.opportunities({ q: q.trim(), stage }), api.companies(q.trim() || undefined)]);
      setOpps(o.opportunities);
      setCompanies(c.companies);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [q, stage]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), q ? 200 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);
  useEffect(() => {
    api.businesses().then((r) => setBusinesses(r.businesses), () => undefined);
  }, []);

  const empty = companies !== null && companies.length === 0 && !q;

  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle="Empresas, contactos con consentimiento, oportunidades y seguimientos."
        actions={
          <>
            <button type="button" className="btn" onClick={() => setTab(tab === 'finder' ? 'opps' : 'finder')}>
              {tab === 'finder' ? 'Volver a clientes' : 'Buscar clientes'}
            </button>
            <button type="button" className="btn" onClick={() => setCreating('company')}>
              <IconPlus size={15} />
              Empresa
            </button>
            <button type="button" className="btn" onClick={() => setPolicyOpen(true)}>
              Política comercial
            </button>
            <button type="button" className="btn btn-primary" disabled={!companies?.length} title={companies?.length ? '' : 'Primero registra una empresa'} onClick={() => setCreating('opp')}>
              <IconPlus size={15} />
              Oportunidad
            </button>
          </>
        }
      />
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}

      {tab === 'finder' ? (
        <Finder onChanged={() => void load()} onOpenOpportunity={setOpenOpp} />
      ) : empty ? (
        <div className="group">
          <EmptyState
            icon={<IconUsers size={22} />}
            title="Aún no hay clientes"
            text="Registra una empresa con datos de fuentes públicas o que te hayan dado. Para contactar a una persona necesitarás registrar su consentimiento."
          >
            <button type="button" className="btn btn-primary" onClick={() => setCreating('company')}>
              Registrar empresa
            </button>
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="tabs-bar">
            <div className="segmented" role="tablist" aria-label="Vista">
              <button type="button" role="tab" aria-selected={tab === 'opps'} onClick={() => setTab('opps')}>
                Oportunidades
              </button>
              <button type="button" role="tab" aria-selected={tab === 'companies'} onClick={() => setTab('companies')}>
                Empresas
              </button>
            </div>
            <div className="toolbar">
              {tab === 'opps' && (
                <select className="select" aria-label="Filtrar por estado" value={stage} onChange={(e) => setStage(e.target.value)}>
                  <option value="">Todos los estados</option>
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      {STAGE_LABELS[s]}
                    </option>
                  ))}
                </select>
              )}
              <input className="input input-search" type="search" placeholder="Buscar" aria-label="Buscar clientes" value={q} onChange={(e) => setQ(e.target.value)} />
              <select
                className="select"
                aria-label="Exportar"
                value=""
                onChange={(e) => {
                  if (e.target.value) window.location.href = `/api/crm-export/${e.target.value}`;
                }}
              >
                <option value="">Exportar CSV…</option>
                <option value="opportunities">Oportunidades</option>
                <option value="companies">Empresas</option>
                <option value="contacts">Contactos</option>
              </select>
            </div>
          </div>

          <div className="group">
            {tab === 'opps' ? (
              opps === null ? (
                <p className="row-empty">Cargando…</p>
              ) : opps.length === 0 ? (
                <p className="row-empty">{q || stage ? 'No hay oportunidades con ese filtro.' : 'Aún no hay oportunidades. Créalas desde una empresa registrada.'}</p>
              ) : (
                opps.map((o) => (
                  <button key={o.id} type="button" className="row row-link crm-row" onClick={() => setOpenOpp(o.id)}>
                    <StatusDot state={stageState(o.stage)} />
                    <span className="row-main">
                      <span className="row-title">{o.title}</span>
                      <span className="row-subtitle" style={{ display: 'block' }}>
                        {o.companyName} · {STAGE_LABELS[o.stage]}
                        {o.businessName ? ` · ${o.businessName}` : ''}
                        {o.nextAction ? ` · Próximo: ${o.nextAction}${o.nextActionAt ? ` (${new Date(o.nextActionAt).toLocaleDateString('es-PE')})` : ''}` : ''}
                      </span>
                    </span>
                    <span className="row-meta">{money(o.valueCents, o.currency)}</span>
                  </button>
                ))
              )
            ) : companies === null ? (
              <p className="row-empty">Cargando…</p>
            ) : companies.length === 0 ? (
              <p className="row-empty">No hay empresas con esa búsqueda.</p>
            ) : (
              companies.map((c) => (
                <button key={c.id} type="button" className="row row-link crm-row" onClick={() => setOpenCompany(c.id)}>
                  <span className="row-main">
                    <span className="row-title">{c.name}</span>
                    <span className="row-subtitle" style={{ display: 'block' }}>
                      {[c.ruc ? `RUC ${c.ruc}` : '', c.industry, c.city, c.businessName].filter(Boolean).join(' · ') || 'Sin datos adicionales'}
                    </span>
                  </span>
                  <span className="row-meta">
                    {c.contacts.filter((p) => p.contactable).length}/{c.contacts.length} contactos autorizados
                  </span>
                </button>
              ))
            )}
          </div>
        </>
      )}

      <CompanySheet
        id={openCompany}
        businesses={businesses}
        creating={creating === 'company'}
        onClose={() => {
          setOpenCompany(null);
          setCreating(null);
          void load();
        }}
        onOpenOpp={(id) => {
          setOpenCompany(null);
          setOpenOpp(id);
        }}
      />
      <OpportunitySheet
        id={openOpp}
        creating={creating === 'opp'}
        companies={companies ?? []}
        businesses={businesses}
        onOpenPolicy={() => setPolicyOpen(true)}
        policyVersion={policyVersion}
        onClose={() => {
          setOpenOpp(null);
          setCreating(null);
          void load();
        }}
      />
      <PolicySheet
        open={policyOpen}
        onClose={() => {
          setPolicyOpen(false);
          setPolicyVersion((v) => v + 1);
        }}
      />
    </>
  );
}

function Activities({ items, onDone }: { items: Activity[]; onDone: (id: number) => void }) {
  if (!items.length) return <p className="row-empty">Sin actividad todavía.</p>;
  return (
    <div className="group" style={{ boxShadow: 'none', background: 'var(--surface-2)', maxHeight: 220, overflowY: 'auto' }}>
      {items.map((a) => (
        <div key={a.id} className="row" style={{ minHeight: 0, padding: '8px 12px' }}>
          <div className="row-main">
            <div className="small">{a.summary}</div>
            <div className="row-subtitle">
              {timeAgo(a.createdAt)}
              {a.dueAt ? ` · para el ${new Date(a.dueAt).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
              {a.doneAt ? ' · hecho' : ''}
            </div>
          </div>
          {a.type === 'follow_up' && !a.doneAt && (
            <button type="button" className="btn btn-sm" onClick={() => onDone(a.id)}>
              Hecho
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function CompanySheet({ id, creating, businesses, onClose, onOpenOpp }: { id: string | null; creating: boolean; businesses: Business[]; onClose: () => void; onOpenOpp: (id: string) => void }) {
  const open = creating || id !== null;
  const [form, setForm] = useState<Record<string, string>>({});
  const [data, setData] = useState<{ company: Company; opportunities: Opportunity[]; activities: Activity[] } | null>(null);
  const [contact, setContact] = useState<Record<string, string> | null>(null);
  const [allCompanies, setAllCompanies] = useState<Company[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (cid: string) => {
    const r = await api.company(cid);
    setData(r);
    setForm({ name: r.company.name, ruc: r.company.ruc ?? '', industry: r.company.industry, city: r.company.city, website: r.company.website, source: r.company.source, notes: r.company.notes, businessId: r.company.businessId ?? '' });
  }, []);

  useEffect(() => {
    setError(null);
    setContact(null);
    setNote('');
    if (id) void load(id).catch((e: Error) => setError(e.message));
    else if (creating) {
      setData(null);
      setForm({ name: '', ruc: '', industry: '', city: '', website: '', source: '', notes: '', businessId: '' });
    }
  }, [id, creating, load]);

  // Si los negocios llegan después de abrir la hoja, solo se propone el primero: no se borra lo escrito.
  const firstBusiness = businesses[0]?.id;
  useEffect(() => {
    if (creating && firstBusiness) setForm((f) => (f['businessId'] ? f : { ...f, businessId: firstBusiness }));
  }, [creating, firstBusiness]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      if (data) await load(data.company.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const editContact = (p: Contact) =>
    run(async () => {
      setAllCompanies((await api.companies()).companies);
      setContact({ id: p.id, companyId: p.companyId, name: p.name, role: p.role, email: p.email, phone: p.phone, consentStatus: p.consentStatus, consentBasis: p.consentBasis });
    });

  const saveContact = () =>
    run(async () => {
      if (!contact || !data) return;
      const { id: contactId, ...body } = contact;
      await api.saveContact(contactId ? body : { ...body, companyId: data.company.id }, contactId);
      setContact(null);
    });

  const save = () =>
    run(async () => {
      const body = { ...form, ruc: form['ruc'] || null, businessId: form['businessId'] || null };
      const c = await api.saveCompany(body, data?.company.id);
      if (!data) await load(c.id);
    });

  const f = (k: string, label: string, props: Record<string, unknown> = {}) => (
    <div className="field" style={{ flex: 1, marginTop: 0 }}>
      <label className="field-label" htmlFor={`co-${k}`}>
        {label}
      </label>
      <input id={`co-${k}`} className="input" value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...props} />
    </div>
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={data ? data.company.name : 'Nueva empresa'}
      footer={
        <>
          {data && (
            <button
              type="button"
              className="btn btn-danger"
              style={{ marginRight: 'auto' }}
              onClick={() => window.confirm(`¿Eliminar «${data.company.name}» con sus contactos y oportunidades?`) && void api.deleteCompany(data.company.id).then(onClose)}
            >
              Eliminar
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cerrar
          </button>
          <button type="button" className="btn btn-primary" disabled={!form['name']?.trim()} onClick={() => void save()}>
            {data ? 'Guardar' : 'Registrar'}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="field-row">{f('name', 'Nombre o razón social', { maxLength: 200 })}</div>
      <div className="field-row" style={{ marginTop: 12 }}>
        {f('ruc', 'RUC (opcional)', { maxLength: 11, inputMode: 'numeric' })}
        {f('industry', 'Rubro')}
        {f('city', 'Ciudad')}
      </div>
      <div className="field-row" style={{ marginTop: 12 }}>
        {f('website', 'Web', { placeholder: 'https://' })}
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="co-business">
            Negocio
          </label>
          <select id="co-business" className="select" style={{ width: '100%' }} value={form['businessId'] ?? ''} onChange={(e) => setForm({ ...form, businessId: e.target.value })}>
            <option value="">Sin negocio</option>
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field-row" style={{ marginTop: 12 }}>
        {f('source', 'Fuente de los datos', { placeholder: 'Por ejemplo: su web oficial, 04/12/2026' })}
      </div>

      {data && (
        <>
          <h3 className="section-title" style={{ marginTop: 20 }}>
            Contactos
          </h3>
          <div className="group" style={{ boxShadow: 'none', background: 'var(--surface-2)' }}>
            {data.company.contacts.length === 0 && <p className="row-empty">Sin contactos. Registra solo a personas que hayan autorizado el contacto o cuyos datos sean públicos y pertinentes.</p>}
            {data.company.contacts.map((p: Contact) => (
              <div key={p.id} className="row" style={{ padding: '8px 12px' }}>
                <StatusDot state={p.contactable ? 'succeeded' : p.optOut || p.consentStatus === 'denied' || p.consentStatus === 'withdrawn' ? 'failed' : 'waiting'} />
                <div className="row-main">
                  <div className="row-title">
                    {p.name}
                    {p.role ? ` · ${p.role}` : ''}
                  </div>
                  <div className="row-subtitle">
                    {[p.email, p.phone].filter(Boolean).join(' · ')}
                    {' · '}
                    {p.optOut ? 'Pidió no ser contactado' : CONSENT_LABELS[p.consentStatus]}
                    {p.consentBasis ? ` (${p.consentBasis})` : ''}
                  </div>
                </div>
                {!p.optOut && (
                  <button type="button" className="btn btn-sm" aria-label={`Editar a ${p.name}`} onClick={() => void editContact(p)}>
                    Editar
                  </button>
                )}
                {!p.optOut && (
                  <button type="button" className="btn btn-sm" onClick={() => window.confirm(`¿Registrar que ${p.name} pidió no ser contactado?`) && void run(() => api.saveContact({ optOut: true }, p.id))}>
                    Registrar baja
                  </button>
                )}
              </div>
            ))}
          </div>
          {contact ? (
            <div className="group" style={{ padding: 12, marginTop: 8, boxShadow: 'none', background: 'var(--surface-2)' }}>
              <div className="field-row">
                <input className="input" aria-label="Nombre del contacto" placeholder="Nombre" value={contact['name'] ?? ''} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
                <input className="input" aria-label="Cargo" placeholder="Cargo" value={contact['role'] ?? ''} onChange={(e) => setContact({ ...contact, role: e.target.value })} />
              </div>
              <div className="field-row" style={{ marginTop: 8 }}>
                <input className="input" aria-label="Correo" placeholder="Correo" value={contact['email'] ?? ''} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
                <input className="input" aria-label="Teléfono" placeholder="Teléfono" value={contact['phone'] ?? ''} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </div>
              <div className="field-row" style={{ marginTop: 8 }}>
                <select className="select" aria-label="Consentimiento" value={contact['consentStatus']} onChange={(e) => setContact({ ...contact, consentStatus: e.target.value })}>
                  {Object.entries(CONSENT_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <input className="input" aria-label="Base del consentimiento" placeholder="Cómo y cuándo lo dio" value={contact['consentBasis'] ?? ''} onChange={(e) => setContact({ ...contact, consentBasis: e.target.value })} />
              </div>
              {contact['id'] && (
                <div className="field-row" style={{ marginTop: 8 }}>
                  <select className="select" aria-label="Empresa del contacto" value={contact['companyId']} onChange={(e) => setContact({ ...contact, companyId: e.target.value })}>
                    {allCompanies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="toolbar" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-sm" onClick={() => setContact(null)}>
                  Cancelar
                </button>
                <button type="button" className="btn btn-sm btn-primary" disabled={(contact['name'] ?? '').trim().length < 2} onClick={() => void saveContact()}>
                  Guardar contacto
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setContact({ name: '', consentStatus: 'unknown' })}>
              Añadir contacto
            </button>
          )}

          {data.opportunities.length > 0 && (
            <>
              <h3 className="section-title" style={{ marginTop: 20 }}>
                Oportunidades
              </h3>
              <div className="group" style={{ boxShadow: 'none', background: 'var(--surface-2)' }}>
                {data.opportunities.map((o) => (
                  <button key={o.id} type="button" className="row row-link crm-row" style={{ padding: '8px 12px' }} onClick={() => onOpenOpp(o.id)}>
                    <span className="row-main">
                      <span className="row-title">{o.title}</span>
                      <span className="row-subtitle" style={{ display: 'block' }}>
                        {STAGE_LABELS[o.stage]}
                      </span>
                    </span>
                    <span className="row-meta">{money(o.valueCents, o.currency)}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {data.company.website && (
            <div className="row" style={{ marginTop: 16 }}>
              <span className="row-main">
                <span className="row-title">Presencia web</span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  Una visita a su página pública (como un navegador) para anotar lo que se observa y las oportunidades. Queda en la actividad con fuente y fecha.
                </span>
              </span>
              <button type="button" className="btn btn-sm" onClick={() => void run(() => api.analyzeWeb(data.company.id))}>
                Analizar web
              </button>
            </div>
          )}

          <h3 className="section-title" style={{ marginTop: 20 }}>
            Actividad
          </h3>
          <div className="field-row" style={{ marginBottom: 8 }}>
            <input className="input" aria-label="Nueva nota" placeholder="Añadir una nota" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn" disabled={!note.trim()} onClick={() => void run(() => api.addActivity({ companyId: data.company.id, type: 'note', summary: note })).then(() => setNote(''))}>
              Añadir
            </button>
          </div>
          <Activities items={data.activities} onDone={(aid) => void run(() => api.completeActivity(aid))} />
        </>
      )}
    </Sheet>
  );
}

function OpportunitySheet({
  id,
  creating,
  companies,
  businesses,
  onClose,
  onOpenPolicy,
  policyVersion,
}: {
  id: string | null;
  creating: boolean;
  companies: Company[];
  businesses: Business[];
  onClose: () => void;
  onOpenPolicy: () => void;
  policyVersion: number;
}) {
  const open = creating || id !== null;
  const [form, setForm] = useState<Record<string, string>>({});
  const [data, setData] = useState<{ opportunity: Opportunity; activities: Activity[]; company: Company } | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (oid: string) => {
    const r = await api.opportunity(oid);
    setData(r);
    const o = r.opportunity;
    setForm({
      title: o.title,
      need: o.need,
      stage: o.stage,
      value: o.valueCents === null ? '' : String(o.valueCents / 100),
      nextAction: o.nextAction,
      nextActionAt: toLocalInput(o.nextActionAt),
      lostReason: o.lostReason,
      companyId: o.companyId,
      businessId: o.businessId ?? '',
    });
  }, []);

  useEffect(() => {
    setError(null);
    setNote('');
    if (id) void load(id).catch((e: Error) => setError(e.message));
    else if (creating) {
      setData(null);
      setForm({ title: '', need: '', stage: 'identified', value: '', nextAction: '', nextActionAt: '', lostReason: '', companyId: '', businessId: '' });
    }
  }, [id, creating, load]);

  // Si la lista de empresas llega después de abrir la hoja, solo se completa la empresa: no se borra lo escrito.
  const firstCompany = companies[0];
  useEffect(() => {
    if (creating && firstCompany) setForm((f) => (f['companyId'] ? f : { ...f, companyId: firstCompany.id, businessId: firstCompany.businessId ?? '' }));
  }, [creating, firstCompany]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      if (data) await load(data.opportunity.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const save = () =>
    run(async () => {
      const body = {
        title: form['title'],
        need: form['need'] ?? '',
        stage: form['stage'],
        valueCents: form['value'] ? Math.round(Number(form['value']) * 100) : null,
        nextAction: form['nextAction'] ?? '',
        nextActionAt: fromLocalInput(form['nextActionAt'] ?? ''),
        lostReason: form['lostReason'] ?? '',
        businessId: form['businessId'] || null,
        ...(data ? {} : { companyId: form['companyId'] }),
      };
      const o = await api.saveOpportunity(body, data?.opportunity.id);
      if (!data) await load(o.id);
    });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={data ? data.opportunity.title : 'Nueva oportunidad'}
      footer={
        <>
          {data && (
            <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={() => window.confirm('¿Eliminar esta oportunidad?') && void api.deleteOpportunity(data.opportunity.id).then(onClose)}>
              Eliminar
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cerrar
          </button>
          <button type="button" className="btn btn-primary" disabled={!form['title']?.trim() || !form['companyId']} onClick={() => void save()}>
            {data ? 'Guardar' : 'Crear'}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      {!data && (
        <div className="field">
          <label className="field-label" htmlFor="op-company">
            Empresa
          </label>
          <select id="op-company" className="select" style={{ width: '100%' }} value={form['companyId']} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {data && <p className="muted small">{data.company.name}</p>}
      <div className="field">
        <label className="field-label" htmlFor="op-title">
          Título
        </label>
        <input id="op-title" className="input" value={form['title'] ?? ''} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Web con reservas en línea" />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="op-need">
          Necesidad detectada
        </label>
        <textarea id="op-need" className="textarea" value={form['need'] ?? ''} maxLength={4000} onChange={(e) => setForm({ ...form, need: e.target.value })} placeholder="Qué problema tiene y por qué podríamos ayudar (con la fuente)" />
      </div>
      <div className="field-row" style={{ marginTop: 16 }}>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="op-stage">
            Estado
          </label>
          <select id="op-stage" className="select" style={{ width: '100%' }} value={form['stage']} onChange={(e) => setForm({ ...form, stage: e.target.value })}>
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="op-value">
            Importe estimado (S/)
          </label>
          <input id="op-value" className="input" type="number" min={0} step="0.01" value={form['value'] ?? ''} onChange={(e) => setForm({ ...form, value: e.target.value })} />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="op-business">
            Negocio
          </label>
          <select id="op-business" className="select" style={{ width: '100%' }} value={form['businessId'] ?? ''} onChange={(e) => setForm({ ...form, businessId: e.target.value })}>
            <option value="">Sin negocio</option>
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field-row" style={{ marginTop: 12 }}>
        <div className="field" style={{ flex: 2, marginTop: 0 }}>
          <label className="field-label" htmlFor="op-next">
            Próxima acción
          </label>
          <input id="op-next" className="input" value={form['nextAction'] ?? ''} maxLength={300} onChange={(e) => setForm({ ...form, nextAction: e.target.value })} placeholder="Enviar la demo" />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="op-when">
            Fecha
          </label>
          <input id="op-when" className="input" type="datetime-local" value={form['nextActionAt'] ?? ''} onChange={(e) => setForm({ ...form, nextActionAt: e.target.value })} />
        </div>
      </div>
      {form['stage'] === 'rejected' && (
        <div className="field">
          <label className="field-label" htmlFor="op-lost">
            Motivo del rechazo
          </label>
          <input id="op-lost" className="input" value={form['lostReason'] ?? ''} maxLength={1000} onChange={(e) => setForm({ ...form, lostReason: e.target.value })} />
        </div>
      )}
      <p className="field-help" style={{ marginTop: 10 }}>
        Para pasar a «Contactado» o a un estado posterior, la empresa debe tener un contacto con consentimiento registrado.
      </p>
      {data && <Conversation key={policyVersion} opportunity={data.opportunity} contacts={data.company.contacts} onOpenPolicy={onOpenPolicy} onChanged={() => void load(data.opportunity.id)} />}
      {data && <CommercialFlow opportunity={data.opportunity} onChanged={() => void load(data.opportunity.id)} />}
      {data && (
        <>
          <h3 className="section-title" style={{ marginTop: 18 }}>
            Actividad
          </h3>
          <div className="field-row" style={{ marginBottom: 8 }}>
            <input className="input" aria-label="Nueva nota de la oportunidad" placeholder="Añadir una nota" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn" disabled={!note.trim()} onClick={() => void run(() => api.addActivity({ opportunityId: data.opportunity.id, type: 'note', summary: note })).then(() => setNote(''))}>
              Añadir
            </button>
          </div>
          <Activities items={data.activities} onDone={(aid) => void run(() => api.completeActivity(aid))} />
        </>
      )}
    </Sheet>
  );
}
