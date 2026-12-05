import { useEffect, useState } from 'react';
import { IconMail } from '../components/icons';
import { EmptyState, PageHeader } from '../components/ui';
import { api, type InboxItem } from '../lib/api';
import { timeAgo } from '../lib/format';
import { navigate } from '../lib/router';

/** Bandeja (§44): todas las conversaciones con clientes; cada una se atiende dentro de su oportunidad. */
export default function Messages() {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.inbox().then((r) => setItems(r.items), (e: Error) => setError(e.message));
  }, []);

  return (
    <>
      <PageHeader title="Mensajes" subtitle="Conversaciones con clientes registradas desde tus canales oficiales. SpookyWorkspace no envía mensajes por su cuenta." />
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="group">
        {items === null ? (
          <p className="row-empty">Cargando…</p>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<IconMail size={22} />}
            title="Aún no hay conversaciones"
            text="Abre una oportunidad en Clientes para registrar lo que te escribió un cliente o preparar una respuesta (con o sin IA)."
          >
            <button type="button" className="btn btn-primary" onClick={() => navigate('/clientes')}>
              Ir a Clientes
            </button>
          </EmptyState>
        ) : (
          items.map((i) => (
            <button key={i.opportunityId} type="button" className="row row-link crm-row" onClick={() => navigate(`/clientes?oportunidad=${i.opportunityId}`)}>
              <span className="row-main">
                <span className="row-title">
                  {i.companyName} · {i.opportunityTitle}
                  {i.awaitingReply && <span className="tag" data-tone="warning">Espera respuesta</span>}
                  {i.drafts > 0 && <span className="tag">{i.drafts === 1 ? '1 borrador' : `${i.drafts} borradores`}</span>}
                  {i.escalations > 0 && <span className="tag" data-tone="warning">Revisar</span>}
                </span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {i.lastDirection === 'in' ? 'Cliente: ' : 'Tú: '}
                  {i.lastBody}
                </span>
              </span>
              <span className="row-meta">{timeAgo(i.lastAt)}</span>
            </button>
          ))
        )}
      </div>
    </>
  );
}
