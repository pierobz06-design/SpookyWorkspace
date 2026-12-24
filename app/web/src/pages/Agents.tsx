import { useCallback, useEffect, useState } from 'react';
import { IconAgent } from '../components/icons';
import { EmptyState, PageHeader, SectionHeader, StatusDot } from '../components/ui';
import { api, type AgentChoice, type AgentId, type AgentRun, type AgentStats, type AgentStatus, type BudgetState, type Settings, type TeamStats } from '../lib/api';
import { formatDateTime, timeAgo } from '../lib/format';
import { onLinkClick } from '../lib/router';
import { NightWork } from './agents/NightWork';

const NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', local: 'IA local' };
const GROUPS: Record<TeamStats['group'], string> = { small: 'Tareas pequeñas', medium: 'Tareas medianas', large: 'Tareas grandes', direct: 'Una sola IA, sin equipo' };

function teamText(s: TeamStats): string {
  if (!s.jobs) return 'Sin datos todavía.';
  const cost = s.medianTokens !== null ? `, mediana de ${s.medianTokens.toLocaleString('es-PE')} tokens y ${s.medianSeconds ?? 0} s` : '';
  if (s.group === 'direct') return `${s.jobs} respuestas con cambios, ${s.finished} correctas${cost}`;
  const review = s.reviewed ? `, ${s.approvedFirst} de ${s.reviewed} aprobadas sin correcciones` : '';
  return `${s.jobs} trabajos, ${s.finished} terminados${review}${cost}`;
}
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
  if (a.pause) return { state: 'waiting', text: `En pausa hasta ${new Date(a.pause.until).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}: ${a.pause.reason}` };
  if (!a.available && a.unavailableReason) return { state: 'waiting', text: a.unavailableReason };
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
  const [budget, setBudget] = useState<BudgetState | null>(null);
  const [stats, setStats] = useState<AgentStats[]>([]);
  const [teamStats, setTeamStats] = useState<TeamStats[]>([]);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async (refresh: boolean) => {
    setChecking(refresh);
    try {
      const r = await api.agents(refresh);
      setAgents(r.agents);
      setRuns(r.runs);
      setBudget(r.budget);
      setStats(r.stats);
      setTeamStats(r.teamStats);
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
                  {a.pause && (
                    <button type="button" className="btn btn-sm" onClick={() => void api.resumeAgent(a.id).then(() => load(false))}>
                      Quitar pausa
                    </button>
                  )}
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
              <label className="row-title" htmlFor="ag-failover">
                Relevo automático
              </label>
              <div className="row-subtitle">Si una IA agota su cuota, pierde la sesión o falla la conexión, otra continúa la tarea y la primera queda en pausa un tiempo.</div>
            </div>
            <input id="ag-failover" type="checkbox" role="switch" className="switch" checked={settings?.agentsFailover ?? true} onChange={(e) => void onUpdate({ agentsFailover: e.target.checked })} />
          </div>
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="ag-default">
                IA predeterminada en el chat
              </label>
              <div className="row-subtitle">En Auto, las IA se reparten el trabajo. Puedes cambiarla en cada mensaje.</div>
            </div>
            <select id="ag-default" className="select" value={settings?.agentsDefault ?? 'auto'} onChange={(e) => void onUpdate({ agentsDefault: e.target.value as AgentChoice })}>
              <option value="auto">Auto (equipo)</option>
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

      <section className="section" aria-labelledby="ag-budget">
        <SectionHeader title="Presupuesto" id="ag-budget" note={budget ? `Hoy: ${budget.used} respuestas${budget.limit ? ` de ${budget.limit}` : ''}` : undefined} />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="bg-daily">
                Respuestas de IA por día
              </label>
              <div className="row-subtitle">Al llegar al límite, las tareas esperan en la cola (no se pierden) hasta el día siguiente o hasta que lo amplíes.</div>
            </div>
            <select id="bg-daily" className="select" value={settings?.budgetDailyRuns ?? 60} onChange={(e) => void onUpdate({ budgetDailyRuns: Number(e.target.value) }).then(() => load(false))}>
              {[20, 40, 60, 100, 200, 0].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'Sin límite' : n}
                </option>
              ))}
            </select>
          </div>
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="bg-project">
                Por proyecto y día
              </label>
            </div>
            <select id="bg-project" className="select" value={settings?.budgetProjectDailyRuns ?? 0} onChange={(e) => void onUpdate({ budgetProjectDailyRuns: Number(e.target.value) })}>
              {[0, 10, 20, 40, 80].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'Sin límite' : n}
                </option>
              ))}
            </select>
          </div>
          {budget?.exceeded && (
            <div className="row">
              <div className="row-main">
                <div className="row-title">Límite de hoy alcanzado</div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void api.extendBudget(20).then(setBudget)}>
                Ampliar hoy (+20)
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="section" aria-labelledby="ag-eval">
        <SectionHeader title="Evaluación" id="ag-eval" note="Datos reales; con pocas respuestas, las conclusiones son poco fiables" />
        <div className="group">
          {stats.map((s) => (
            <div key={s.agent} className="row">
              <div className="row-main">
                <div className="row-title">{NAMES[s.agent]}</div>
                <div className="row-subtitle">
                  {s.runs === 0
                    ? 'Sin respuestas todavía.'
                    : `${s.runs} respuestas · ${s.succeeded} correctas · ${s.failed} con error · ${s.writes} con cambios${s.medianSeconds !== null ? ` · mediana ${s.medianSeconds} s` : ''} · valoradas: ${s.useful} útiles, ${s.notUseful} no útiles`}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="ag-team">
        <SectionHeader title="Trabajo en equipo" id="ag-team" note="Compara resultados y consumo reales antes de decidir si te conviene" />
        <div className="group">
          {teamStats.map((s) => (
            <div key={s.group} className="row">
              <div className="row-main">
                <div className="row-title">{GROUPS[s.group]}</div>
                <div className="row-subtitle">{teamText(s)}</div>
              </div>
            </div>
          ))}
        </div>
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
      <NightWork />
    </>
  );
}
