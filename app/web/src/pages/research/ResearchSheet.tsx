import { useEffect, useState } from 'react';
import { Sheet } from '../../components/ui';
import { api, type AgentId, type Business, type ResearchKind } from '../../lib/api';
import { navigate } from '../../lib/router';

const KINDS: Record<ResearchKind, { label: string; hint: string }> = {
  idea: { label: 'Idea de negocio', hint: 'Ejemplo: «mantenimiento web mensual para clínicas dentales de Lima»' },
  market: { label: 'Mercado o sector', hint: 'Ejemplo: «tiendas en línea de ropa en Arequipa»' },
  company: { label: 'Empresa o competidor', hint: 'Ejemplo: el nombre de una agencia o de un posible cliente' },
  prospects: { label: 'Buscar empresas (posibles clientes)', hint: 'Ejemplo: «clínicas dentales en Miraflores sin reservas en línea»' },
};

/**
 * Investigar una idea (§39): crea un proyecto de investigación y la IA escribe informe.md con
 * hechos (fuente y fecha), estimaciones e hipótesis separados.
 */
export function ResearchSheet({ open, onClose, businesses }: { open: boolean; onClose: () => void; businesses: Business[] }) {
  const [topic, setTopic] = useState('');
  const [kind, setKind] = useState<ResearchKind>('idea');
  const [context, setContext] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [agent, setAgent] = useState<AgentId>('claude');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTopic('');
    setContext('');
    setError(null);
  }, [open]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.startResearch({ topic: topic.trim(), kind, ...(context.trim() ? { context: context.trim() } : {}), businessId: businessId || null, agent });
      onClose();
      navigate(`/proyectos/${r.projectId}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Investigar una idea"
      footer={
        <button type="button" className="btn btn-primary" disabled={busy || topic.trim().length < 3} onClick={() => void start()}>
          {busy ? 'Creando…' : 'Empezar investigación'}
        </button>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <p className="muted small" style={{ marginTop: 0 }}>
        Se crea un proyecto de investigación y la IA escribe un informe (informe.md) con demanda, competencia, costos, riesgos, legalidad y rentabilidad. Separa hechos con fuente, estimaciones e hipótesis. No invierte, no contrata ni contacta a nadie.
      </p>
      <div className="field">
        <label className="field-label" htmlFor="rs-kind">
          Qué tipo de investigación
        </label>
        <select id="rs-kind" className="select" style={{ width: '100%' }} value={kind} onChange={(e) => setKind(e.target.value as ResearchKind)}>
          {Object.entries(KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="rs-topic">
          Qué quieres investigar
        </label>
        <input id="rs-topic" className="input" maxLength={300} placeholder={KINDS[kind].hint} value={topic} onChange={(e) => setTopic(e.target.value)} />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="rs-context">
          Contexto (opcional)
        </label>
        <textarea id="rs-context" className="textarea" maxLength={2000} placeholder="Presupuesto disponible, ciudad, cuánto tiempo puedes dedicarle…" value={context} onChange={(e) => setContext(e.target.value)} />
      </div>
      <div className="field-row" style={{ marginTop: 12 }}>
        {businesses.length > 0 && (
          <select className="select" aria-label="Negocio relacionado" value={businessId} onChange={(e) => setBusinessId(e.target.value)}>
            <option value="">Sin negocio relacionado</option>
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        <select className="select" aria-label="IA" value={agent} onChange={(e) => setAgent(e.target.value as AgentId)}>
          <option value="claude">Claude (busca en la web)</option>
          <option value="codex">Codex (sin búsqueda web)</option>
          <option value="gemini">Gemini (sin búsqueda web)</option>
        </select>
      </div>
      {agent !== 'claude' && <p className="muted small">Sin búsqueda web, el informe se basa en lo que la IA ya sabe y marcará como hipótesis lo que no pueda verificar.</p>}
    </Sheet>
  );
}
