import { useCallback, useEffect, useState } from 'react';
import { IconCalendar, IconPlus } from '../components/icons';
import { EmptyState, PageHeader, Sheet } from '../components/ui';
import { api, type Meeting, type Opportunity } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { navigate } from '../lib/router';

const STATUS: Record<Meeting['status'], string> = { planned: 'Programada', done: 'Realizada', cancelled: 'Cancelada' };
const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);

/**
 * Reuniones (§48): preparación con archivos reales (PPTX, DOCX, PDF), preguntas difíciles,
 * estrategia privada y ensayo con la IA como cliente.
 */
export default function Meetings() {
  const [items, setItems] = useState<Meeting[] | null>(null);
  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.meetings().then((r) => setItems(r.meetings), (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
    api.opportunities({}).then((r) => setOpps(r.opportunities.filter((o) => o.stage !== 'rejected')), () => undefined);
  }, [load]);

  return (
    <>
      <PageHeader
        title="Reuniones"
        subtitle="Prepara cada reunión con presentación, guion, cotización y un ensayo con la IA como cliente."
        actions={
          <button type="button" className="btn btn-primary" disabled={!opps.length} title={opps.length ? '' : 'Primero crea una oportunidad en Clientes'} onClick={() => setOpen('new')}>
            <IconPlus size={15} />
            Nueva reunión
          </button>
        }
      />
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="group">
        {items === null ? (
          <p className="row-empty">Cargando…</p>
        ) : items.length === 0 ? (
          <EmptyState icon={<IconCalendar size={22} />} title="Aún no hay reuniones" text="Programa una reunión a partir de una oportunidad. Los archivos se guardan en la carpeta de su demo privada.">
            {opps.length ? (
              <button type="button" className="btn btn-primary" onClick={() => setOpen('new')}>
                Nueva reunión
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => navigate('/clientes')}>
                Ir a Clientes
              </button>
            )}
          </EmptyState>
        ) : (
          items.map((m) => (
            <button key={m.id} type="button" className="row row-link crm-row meeting-row" onClick={() => setOpen(m.id)}>
              <span className="row-main">
                <span className="row-title">
                  {m.companyName} · {m.opportunityTitle} <span className="tag">{STATUS[m.status]}</span>
                </span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {m.scheduledAt ? formatDateTime(m.scheduledAt) : 'Sin fecha'}
                  {m.objective ? ` · ${m.objective}` : ''}
                  {m.files.length ? ` · ${m.files.length} archivos listos` : ''}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
      <MeetingSheet
        id={open}
        opps={opps}
        onClose={() => {
          setOpen(null);
          void load();
        }}
        onCreated={(id) => {
          setOpen(id);
          void load();
        }}
      />
    </>
  );
}

function MeetingSheet({ id, opps, onClose, onCreated }: { id: string | 'new' | null; opps: Opportunity[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [m, setM] = useState<Meeting | null>(null);
  const [form, setForm] = useState({ opportunityId: '', scheduledAt: '', objective: '', demoUrl: '', outcome: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [turns, setTurns] = useState<{ role: 'client' | 'me'; text: string; feedback?: string }[]>([]);
  const [answer, setAnswer] = useState('');

  useEffect(() => {
    setError(null);
    setInfo(null);
    setTurns([]);
    setAnswer('');
    if (id === 'new') {
      setM(null);
      setForm({ opportunityId: opps[0]?.id ?? '', scheduledAt: '', objective: '', demoUrl: '', outcome: '' });
    } else if (id) {
      api.meetings().then((r) => {
        const found = r.meetings.find((x) => x.id === id) ?? null;
        setM(found);
        if (found) setForm({ opportunityId: found.opportunityId, scheduledAt: toLocalInput(found.scheduledAt), objective: found.objective, demoUrl: found.demoUrl, outcome: found.outcome });
      }, (e: Error) => setError(e.message));
    }
  }, [id, opps]);

  const act = async (label: string, fn: () => Promise<Meeting | void>, ok?: string) => {
    setError(null);
    setInfo(null);
    setBusy(label);
    try {
      const r = await fn();
      if (r) {
        setM(r);
        if (r.warnings?.length) setInfo(r.warnings.join(' '));
        else if (ok) setInfo(ok);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    act('save', async () => {
      const body = { scheduledAt: fromLocalInput(form.scheduledAt), objective: form.objective, demoUrl: form.demoUrl.trim(), outcome: form.outcome };
      if (m) return api.saveMeeting(body, m.id);
      const created = await api.saveMeeting({ ...body, opportunityId: form.opportunityId });
      onCreated(created.id);
      return created;
    }, 'Guardado.');

  const rehearseStep = (history: { role: 'client' | 'me'; text: string }[]) =>
    act('rehearse', async () => {
      const r = await api.rehearse(m!.id, history);
      setTurns((prev) => {
        const next = [...prev];
        if (r.feedback && next.length && next[next.length - 1]!.role === 'me') next[next.length - 1] = { ...next[next.length - 1]!, feedback: r.feedback };
        return [...next, { role: 'client', text: r.reply }];
      });
    });

  return (
    <Sheet
      open={id !== null}
      onClose={onClose}
      title={m ? `${m.companyName} · ${m.opportunityTitle}` : 'Nueva reunión'}
      footer={
        <>
          {m && (
            <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={() => window.confirm('¿Eliminar esta reunión? Los archivos generados no se borran.') && void api.deleteMeeting(m.id).then(onClose)}>
              Eliminar
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cerrar
          </button>
          <button type="button" className="btn btn-primary" disabled={busy !== null || (!m && !form.opportunityId)} onClick={() => void save()}>
            {m ? 'Guardar' : 'Crear'}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      {info && (
        <div className="notice" data-tone="ok" role="status">
          {info}
        </div>
      )}
      {!m && (
        <div className="field">
          <label className="field-label" htmlFor="mt-opp">
            Oportunidad
          </label>
          <select id="mt-opp" className="select" style={{ width: '100%' }} value={form.opportunityId} onChange={(e) => setForm({ ...form, opportunityId: e.target.value })}>
            {opps.map((o) => (
              <option key={o.id} value={o.id}>
                {o.companyName} · {o.title}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="field-row" style={{ marginTop: 12 }}>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="mt-when">
            Fecha y hora
          </label>
          <input id="mt-when" className="input" type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} />
        </div>
        <div className="field" style={{ flex: 2, marginTop: 0 }}>
          <label className="field-label" htmlFor="mt-demo">
            Dirección de la demo en ejecución (opcional)
          </label>
          <input id="mt-demo" className="input" placeholder="http://localhost:5173" value={form.demoUrl} onChange={(e) => setForm({ ...form, demoUrl: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="mt-obj">
          Objetivo
        </label>
        <input id="mt-obj" className="input" maxLength={2000} placeholder="Presentar la demo y acordar el siguiente paso" value={form.objective} onChange={(e) => setForm({ ...form, objective: e.target.value })} />
      </div>

      {m && (
        <>
          <h3 className="section-title" style={{ marginTop: 18 }}>
            Preparación
          </h3>
          <div className="group">
            <div className="row">
              <span className="row-main">
                <span className="row-title">Contenido con IA</span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {m.prep
                    ? `Preparado por ${m.prepAgent ?? 'IA'}: ${m.prep.slides.length} diapositivas, ${m.prep.qa.length} preguntas.`
                    : 'Opcional. Sin IA se usa solo lo registrado (necesidad, cotización y conversación). Lo no construido se marca como propuesta futura.'}
                </span>
              </span>
              <button type="button" className="btn" disabled={busy !== null} onClick={() => void act('prep', () => api.prepareMeeting(m.id), 'Preparación lista.')}>
                {busy === 'prep' ? 'Preparando…' : m.prep ? 'Rehacer con IA' : 'Preparar con IA'}
              </button>
            </div>
            <div className="row">
              <span className="row-main">
                <span className="row-title">Archivos de la reunión</span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {m.files.length ? m.files.join(' · ') : 'Presentación PPTX, guion DOCX, cotización PDF y preparación privada, en la carpeta de la demo.'}
                </span>
              </span>
              <span style={{ display: 'flex', gap: 6 }}>
                {m.files.length > 0 && (
                  <button type="button" className="btn" onClick={() => void act('open', () => api.openMeeting(m.id).then(() => undefined))}>
                    Abrir carpeta
                  </button>
                )}
                <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void act('pkg', () => api.meetingPackage(m.id), 'Archivos generados.')}>
                  {busy === 'pkg' ? 'Generando…' : m.files.length ? 'Regenerar' : 'Generar archivos'}
                </button>
              </span>
            </div>
          </div>

          {m.prep && m.prep.qa.some((q) => q.difficult) && (
            <>
              <h3 className="section-title" style={{ marginTop: 18 }}>
                Preguntas difíciles
              </h3>
              <div className="group">
                {m.prep.qa
                  .filter((q) => q.difficult)
                  .map((q, i) => (
                    <div className="row" key={i}>
                      <span className="row-main">
                        <span className="row-title">{q.question}</span>
                        <span className="row-subtitle" style={{ display: 'block' }}>
                          {q.answer}
                        </span>
                      </span>
                    </div>
                  ))}
              </div>
            </>
          )}

          <h3 className="section-title" style={{ marginTop: 18 }}>
            Ensayo con la IA como cliente
          </h3>
          <div className="msg-list">
            {turns.map((t, i) => (
              <div key={i} className="msg" data-dir={t.role === 'me' ? 'out' : 'in'}>
                <div className="msg-meta">{t.role === 'me' ? 'Tú' : 'Cliente (IA)'}</div>
                <div className="msg-body">{t.text}</div>
                {t.feedback && <div className="msg-insights">Consejo: {t.feedback}</div>}
              </div>
            ))}
          </div>
          {turns.length === 0 ? (
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void rehearseStep([])}>
              {busy === 'rehearse' ? 'Pensando…' : 'Empezar ensayo'}
            </button>
          ) : (
            <div className="msg-composer">
              <textarea className="textarea" aria-label="Tu respuesta en el ensayo" value={answer} maxLength={4000} onChange={(e) => setAnswer(e.target.value)} placeholder="Responde como lo harías en la reunión" />
              <div className="msg-actions" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!answer.trim() || busy !== null}
                  onClick={() => {
                    const history = [...turns.map(({ role, text }) => ({ role, text })), { role: 'me' as const, text: answer.trim() }];
                    setTurns([...turns, { role: 'me', text: answer.trim() }]);
                    setAnswer('');
                    void rehearseStep(history);
                  }}
                >
                  {busy === 'rehearse' ? 'Pensando…' : 'Responder'}
                </button>
              </div>
            </div>
          )}

          <h3 className="section-title" style={{ marginTop: 18 }}>
            Después de la reunión
          </h3>
          <div className="field-row">
            <input className="input" aria-label="Resultado de la reunión" placeholder="¿Qué se acordó?" maxLength={4000} value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })} />
            <button type="button" className="btn" disabled={busy !== null || m.status === 'done'} onClick={() => void act('done', () => api.saveMeeting({ status: 'done', outcome: form.outcome }, m.id), 'Registrada como realizada.')}>
              Marcar realizada
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
