import { useCallback, useEffect, useState } from 'react';
import { IconAgent } from '../components/icons';
import { EmptyState, PageHeader, SectionHeader, StatusDot } from '../components/ui';
import { api, type AgentId, type AgentRun, type AgentStatus, type Settings } from '../lib/api';
import { formatDateTime, timeAgo } from '../lib/format';
import { onLinkClick } from '../lib/router';

const NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
const ERROR_LABEL: Record<string, string> = {
  quota: 'cuota agotada',
  auth: 'sin sesión',
  not_installed: 'no instalado',
  timeout: 'tiempo agotado',
  network: 'sin conexión',
  other: 'error',
};

function statusOf(a: AgentStatus): { state: string; text: string } {
  if (!a.installed) return { state: 'failed', text: `${a.tool} no está instalado` };
  if (!a.enabled) return { state: 'stopped', text: 'Desactivada por ti' };
  if (a.signedIn === false) return { state: 'failed', text: 'Sin sesión iniciada' };
  if (a.signedIn === null) return { state: 'waiting', text: 'Sesión sin comprobar' };
  return { state: 'succeeded', text: 'Disponible' };
}

function quotaText(a: AgentStatus): string {
  if (!a.quota?.windows.length) return a.id === 'codex' ? 'Cuota: desconocida (Codex no la informa en modo automático)' : 'Cuota: desconocida hasta la primera respuesta';
  const parts = a.quota.windows.map((w) => `${w.label}: ${w.remainingPercent === null ? 'desconocida' : `${w.remainingPercent}% disponible`}${w.resetsAt ? ` (se renueva ${timeAgo(w.resetsAt)})` : ''}`);
  return `${parts.join(' · ')} · actualizado ${timeAgo(a.quota.updatedAt)}`;
}

/** Agentes IA (§10–14): estado real de cada proveedor, sin cifras inventadas. */
export default function Agents({ settings, onUpdate }: { settings: Settings | null; onUpdate: (patch: Partial<Settings>) => Promise<void> }) {
  const [agents, setAgents] = useState<AgentStatus[] | null>(null);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async (refresh: boolean) => {
    setChecking(refresh);
    try {
      const r = await api.agents(refresh);
      setAgents(r.agents);
      setRuns(r.runs);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const toggle = async (id: AgentId, enabled: boolean) => {
    const current = settings?.agentsDisabled ?? [];
    await onUpdate({ agentsDisabled: enabled ? current.filter((x) => x !== id) : [...current, id] });
    await load(false);
  };

  return (
    <>
      <PageHeader
        title="Agentes IA"
        subtitle="Claude, Codex y Gemini mediante sus herramientas oficiales y con tus suscripciones."
        actions={
          <button type="button" className="btn" disabled={checking} onClick={() => void load(true)}>
            {checking ? 'Comprobando…' : 'Comprobar de nuevo'}
          </button>
        }
      />
      {message && (
        <div className="notice" data-tone="danger" role="alert">
          {message}
        </div>
      )}

      <section className="section" aria-labelledby="ag-list">
        <SectionHeader title="Proveedores" id="ag-list" note="Comprobar no gasta cuota" />
        <div className="group">
          {agents === null ? (
            <p className="row-empty">Comprobando…</p>
          ) : (
            agents.map((a) => {
              const st = statusOf(a);
              return (
                <div key={a.id} className="row">
                  <span className="row-icon" aria-hidden="true" style={{ fontWeight: 700 }}>
                    {a.name.charAt(0)}
                  </span>
                  <div className="row-main">
                    <div className="row-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {a.name}
                      <StatusDot state={st.state} label={st.text} />
                      <span className="row-meta" style={{ fontWeight: 400 }}>
                        {st.text}
                      </span>
                    </div>
                    <div className="row-subtitle">
                      {a.vendor} · {a.tool}
                      {a.version ? ` ${a.version}` : ''}
                      {a.detail ? ` · ${a.detail}` : ''}
                    </div>
                    {a.installed && a.signedIn !== false && <div className="row-subtitle">{quotaText(a)}</div>}
                  </div>
                  {a.id === 'gemini' && a.installed && a.signedIn === false && (
                    <button type="button" className="btn btn-sm" onClick={() => void api.geminiSignIn().then(() => setMessage(null))}>
                      Iniciar sesión
                    </button>
                  )}
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    aria-label={`Usar ${a.name}`}
                    checked={a.enabled}
                    disabled={!a.installed}
                    onChange={(e) => void toggle(a.id, e.target.checked)}
                  />
                </div>
              );
            })
          )}
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="ag-default">
                IA predeterminada en el chat
              </label>
              <div className="row-subtitle">Puedes cambiarla en cada mensaje.</div>
            </div>
            <select id="ag-default" className="select" value={settings?.agentsDefault ?? 'claude'} onChange={(e) => void onUpdate({ agentsDefault: e.target.value as AgentId })}>
              {(['claude', 'codex', 'gemini'] as const).map((id) => (
                <option key={id} value={id}>
                  {NAMES[id]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="field-help" style={{ margin: '10px 4px 0' }}>
          Cada IA trabaja solo en la carpeta del proyecto: Claude en modo restringido (sin consola ni navegación web), Codex y Gemini dentro de su entorno aislado. Los cambios se aplican según el modo de supervisión
          de cada proyecto. Si cancelas una suscripción, desactiva esa IA aquí: tus proyectos y conversaciones se conservan.
        </p>
      </section>

      <section className="section" aria-labelledby="ag-runs">
        <SectionHeader title="Actividad reciente" id="ag-runs" note="Consumo informado por cada herramienta" />
        <div className="group">
          {runs.length === 0 ? (
            <EmptyState icon={<IconAgent size={22} />} title="Sin actividad todavía" text="Cuando una IA responda en el chat de un proyecto, aquí verás la duración y los tokens que informó." />
          ) : (
            runs.map((r) => (
              <div key={r.id} className="row">
                <StatusDot state={r.status === 'succeeded' ? 'succeeded' : r.status === 'running' ? 'running' : r.status === 'cancelled' ? 'stopped' : 'failed'} />
                <div className="row-main">
                  <div className="row-title">
                    {NAMES[r.agent]}
                    <span className="row-meta" style={{ fontWeight: 400 }}>
                      {' · '}
                      {r.access === 'write' ? 'con cambios' : 'solo lectura'}
                      {r.status === 'failed' && r.error_kind ? ` · ${ERROR_LABEL[r.error_kind] ?? r.error_kind}` : ''}
                      {r.status === 'cancelled' ? ' · detenida' : ''}
                    </span>
                  </div>
                  <div className="row-subtitle">
                    {r.project_id ? (
                      <a href={`/proyectos/${r.project_id}`} onClick={(e) => onLinkClick(e, `/proyectos/${r.project_id}`)}>
                        {r.project}
                      </a>
                    ) : (
                      'Proyecto eliminado'
                    )}
                    {r.duration_ms !== null ? ` · ${(r.duration_ms / 1000).toFixed(1)} s` : ''}
                    {r.input_tokens !== null ? ` · ${r.input_tokens.toLocaleString('es-PE')} tokens de entrada, ${(r.output_tokens ?? 0).toLocaleString('es-PE')} de salida` : ''}
                    {r.cost_usd_estimated !== null ? ` · equivalente estimado en API: US$ ${r.cost_usd_estimated.toFixed(3)} (no es un cobro)` : ''}
                  </div>
                </div>
                <span className="row-meta" title={formatDateTime(r.started_at)}>
                  {timeAgo(r.started_at)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
}
