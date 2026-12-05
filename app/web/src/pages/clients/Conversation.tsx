import { useCallback, useEffect, useState } from 'react';
import { api, type Channel, type Contact, type CrmMessage, type Opportunity } from '../../lib/api';
import { formatDateTime } from '../../lib/format';

/**
 * Conversación con el cliente (§44, §45). La app no envía nada: el usuario envía desde su
 * correo o WhatsApp oficiales y aquí lo registra. La IA solo propone borradores.
 */

export const CHANNEL_LABELS: Record<Channel, string> = { email: 'Correo', whatsapp: 'WhatsApp', phone: 'Llamada', meeting: 'Reunión', form: 'Formulario', other: 'Otro' };
const CHANNELS = Object.keys(CHANNEL_LABELS) as Channel[];

function Insights({ m }: { m: CrmMessage }) {
  const groups: [string, string[] | undefined][] = [
    ['Necesidades', m.insights.needs],
    ['Objeciones', m.insights.objections],
    ['Acuerdos', m.insights.agreements],
    ['Preguntas', m.insights.questions],
  ];
  const shown = groups.filter(([, v]) => v?.length);
  if (!shown.length && !m.insights.nextStep) return null;
  return (
    <div className="msg-insights">
      {shown.map(([k, v]) => (
        <span key={k}>
          <strong>{k}:</strong> {v!.join(' · ')}
        </span>
      ))}
      {m.insights.nextStep && (
        <span>
          <strong>Siguiente paso:</strong> {m.insights.nextStep}
        </span>
      )}
    </div>
  );
}

export function Conversation({ opportunity, contacts, onOpenPolicy, onChanged }: { opportunity: Opportunity; contacts: Contact[]; onOpenPolicy: () => void; onChanged: () => void }) {
  const [messages, setMessages] = useState<CrmMessage[]>([]);
  const [hasPolicy, setHasPolicy] = useState(true);
  const [aiAvailable, setAiAvailable] = useState(false);
  const [contactId, setContactId] = useState<string>(contacts.find((c) => c.contactable)?.id ?? contacts[0]?.id ?? '');
  const [channel, setChannel] = useState<Channel>('email');
  const [text, setText] = useState('');
  const [check, setCheck] = useState<{ ok: boolean; reasons: string[] } | null>(null);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api.crmMessages(opportunity.id);
    setMessages(r.messages);
    setHasPolicy(r.policy !== null);
    setAiAvailable(r.aiAvailable);
  }, [opportunity.id]);

  useEffect(() => {
    void load().catch((e: Error) => setError(e.message));
  }, [load]);

  useEffect(() => {
    let alive = true;
    api.canContact(opportunity.id, contactId || null, channel).then((r) => alive && setCheck(r), () => undefined);
    return () => {
      alive = false;
    };
  }, [opportunity.id, contactId, channel, messages, opportunity.stage]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(label);
    try {
      await fn();
      await load();
      onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const contact = contacts.find((c) => c.id === contactId) ?? null;
  const target = { contactId: contactId || null, channel };

  return (
    <section aria-label="Conversación con el cliente">
      <h3 className="section-title" style={{ marginTop: 18 }}>
        Conversación
      </h3>
      {!hasPolicy && (
        <div className="notice" data-tone="warning" role="status">
          La comunicación comercial está desactivada hasta que configures tu política (consentimiento, frecuencia, horario y retención).{' '}
          <button type="button" className="btn btn-sm" onClick={onOpenPolicy}>
            Configurar política
          </button>
        </div>
      )}
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}

      <div className="msg-list">
        {messages.length === 0 && <p className="row-empty">Aún no hay mensajes. Registra lo que te escribió el cliente o prepara un primer mensaje.</p>}
        {messages.map((m) => {
          const draft = m.status === 'draft';
          const value = editing[m.id];
          const to = contacts.find((c) => c.id === m.contactId);
          return (
            <div key={m.id} className="msg" data-dir={m.direction} data-status={m.status}>
              <div className="msg-meta">
                {m.direction === 'in' ? (m.contactName ?? 'Cliente') : draft ? `Borrador${m.author === 'ai' ? ` de ${m.agent ?? 'IA'}` : ''}` : 'Tú'} · {CHANNEL_LABELS[m.channel]}
                {m.direction === 'out' && m.contactName ? ` · para ${m.contactName}` : ''} · {formatDateTime(m.sentAt ?? m.createdAt)}
              </div>
              {value !== undefined ? (
                <textarea className="textarea" aria-label="Editar borrador" value={value} maxLength={20000} onChange={(e) => setEditing({ ...editing, [m.id]: e.target.value })} />
              ) : (
                <div className="msg-body">{m.body}</div>
              )}
              {m.escalate && (
                <div className="notice" data-tone="warning" role="status" style={{ margin: '8px 0 0' }}>
                  Revísalo tú: {m.escalateReason}
                </div>
              )}
              <Insights m={m} />
              {draft && (
                <div className="msg-actions">
                  {value !== undefined ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!value.trim() || busy !== null}
                      onClick={() =>
                        void act('save', () => api.updateDraft(m.id, { contactId: m.contactId, channel: m.channel, body: value })).then((ok) => {
                          if (ok) {
                            const next = { ...editing };
                            delete next[m.id];
                            setEditing(next);
                          }
                        })
                      }
                    >
                      Guardar cambios
                    </button>
                  ) : (
                    <button type="button" className="btn btn-sm" onClick={() => setEditing({ ...editing, [m.id]: m.body })}>
                      Editar
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => void navigator.clipboard?.writeText(m.body)}>
                    Copiar
                  </button>
                  {m.channel === 'email' && to?.email && to.contactable && (
                    <a className="btn btn-sm" href={`mailto:${encodeURIComponent(to.email)}?subject=${encodeURIComponent(opportunity.title)}&body=${encodeURIComponent(m.body)}`}>
                      Abrir en mi correo
                    </a>
                  )}
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy !== null || value !== undefined} onClick={() => void act('sent', () => api.markSent(m.id))}>
                    Ya lo envié
                  </button>
                  <button type="button" className="btn btn-sm btn-danger" disabled={busy !== null} onClick={() => void act('discard', () => api.discardDraft(m.id))}>
                    Descartar
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="msg-composer">
        <div className="field-row">
          <select className="select" aria-label="Contacto" value={contactId} onChange={(e) => setContactId(e.target.value)} style={{ flex: 2 }}>
            <option value="">Sin contacto</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.contactable ? '' : ' (sin consentimiento)'}
              </option>
            ))}
          </select>
          <select className="select" aria-label="Canal" value={channel} onChange={(e) => setChannel(e.target.value as Channel)} style={{ flex: 1 }}>
            {CHANNELS.map((c) => (
              <option key={c} value={c}>
                {CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        <textarea
          className="textarea"
          aria-label="Mensaje"
          placeholder="Pega aquí lo que te escribió el cliente, escribe tu mensaje o da indicaciones a la IA («responde su duda de precio»)"
          value={text}
          maxLength={20000}
          onChange={(e) => setText(e.target.value)}
          style={{ marginTop: 8 }}
        />
        {check && !check.ok && hasPolicy && (
          <p className="field-help" role="status">
            Aún no puedes enviar a {contact?.name ?? 'este destinatario'}: {check.reasons.join(' ')}
          </p>
        )}
        <div className="msg-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-sm" disabled={!text.trim() || busy !== null} onClick={() => void act('in', () => api.inbound(opportunity.id, { ...target, body: text })).then((ok) => ok && setText(''))}>
            Registrar lo que recibí
          </button>
          <button type="button" className="btn btn-sm" disabled={!text.trim() || busy !== null} onClick={() => void act('draft', () => api.draft(opportunity.id, { ...target, body: text })).then((ok) => ok && setText(''))}>
            Guardar borrador
          </button>
          {aiAvailable && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!hasPolicy || busy !== null}
              title={hasPolicy ? 'La IA redacta un borrador con tus límites de precio; tú decides si lo envías' : 'Configura primero la política comercial'}
              onClick={() => void act('ai', () => api.aiDraft(opportunity.id, { ...target, guidance: text })).then((ok) => ok && setText(''))}
            >
              {busy === 'ai' ? 'Redactando…' : 'Borrador con IA'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
