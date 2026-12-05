import { useCallback, useEffect, useState } from 'react';
import { SectionHeader, Sheet } from '../../components/ui';
import { api, type CloudAgent, type CloudReadiness, type CloudRun, type NightJob } from '../../lib/api';
import { formatDateTime } from '../../lib/format';

const STATUS: Record<CloudRun['status'], string> = { sent: 'Trabajando en la nube', ready: 'Resultado listo', error: 'Con error', failed: 'No se envió' };
const AGENT: Record<CloudAgent, string> = { claude: 'Claude', codex: 'Codex' };

/**
 * Trabajo en la nube con la PC apagada (Fase 15, §51): lista de envíos y sus resultados.
 * La app solo lanza el agente oficial del proveedor y enlaza a la rama resultante en GitHub;
 * integrar o descartar los cambios es siempre decisión del usuario.
 */
export function CloudRuns({ refreshKey }: { refreshKey: number }) {
  const [runs, setRuns] = useState<CloudRun[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.cloudRuns().then((r) => setRuns(r.runs), (e: Error) => setError(e.message)), []);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!runs.length) return null;
  return (
    <>
      <SectionHeader id="trabajo-nube" title="Trabajo en la nube" />
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="group">
        {runs.map((c) => (
          <div key={c.id} className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <span className="row-main">
              <span className="row-title">
                {c.title} <span className="tag">{c.reviewedAt ? 'Revisado' : STATUS[c.status]}</span>
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                {c.projectName} · {AGENT[c.agent]} · {c.repo} ({c.baseBranch}) · {formatDateTime(c.createdAt)}
                {c.remoteStatus ? ` · estado: ${c.remoteStatus}` : ''}
                {c.branches.length ? ` · ramas nuevas: ${c.branches.map((b) => b.name).join(', ')}` : ''}
                {c.error ? ` · ${c.error}` : ''}
              </span>
            </span>
            <span className="row-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {c.sessionUrl && (
                <a className="btn btn-sm" href={c.sessionUrl} target="_blank" rel="noopener noreferrer">
                  Abrir sesión
                </a>
              )}
              {c.branches.map((b) => (
                <a key={b.name} className="btn btn-sm" href={b.url} target="_blank" rel="noopener noreferrer" title="Comparar en GitHub; desde ahí puedes abrir un pull request si te convence">
                  Ver cambios: {b.name}
                </a>
              ))}
              {c.status !== 'failed' && !c.reviewedAt && (
                <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void act(`check-${c.id}`, () => api.checkCloud(c.id))}>
                  {busy === `check-${c.id}` ? 'Comprobando…' : 'Comprobar ahora'}
                </button>
              )}
              {!c.reviewedAt && (
                <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void act(`rev-${c.id}`, () => api.cloudReviewed(c.id))}>
                  Marcar revisado
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

/** Hoja para enviar un objetivo nocturno a la nube oficial del proveedor (acción del usuario). */
export function SendToCloud({ job, onClose, onSent }: { job: NightJob | null; onClose: () => void; onSent: () => void }) {
  const [agent, setAgent] = useState<CloudAgent>('claude');
  const [env, setEnv] = useState('');
  const [ready, setReady] = useState<CloudReadiness | null>(null);
  const [busy, setBusy] = useState<'check' | 'send' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<CloudRun | null>(null);

  useEffect(() => {
    setReady(null);
    setSent(null);
    setError(null);
    if (job?.agent === 'codex') setAgent('codex');
    else setAgent('claude');
  }, [job]);

  const check = useCallback(async () => {
    if (!job) return;
    setBusy('check');
    setError(null);
    try {
      setReady(await api.cloudReadiness(job.id, agent));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, [job, agent]);

  useEffect(() => {
    if (job) void check();
  }, [job, check]);

  const send = async () => {
    if (!job) return;
    setBusy('send');
    setError(null);
    try {
      const r = await api.launchCloud(job.id, agent, agent === 'codex' ? env : undefined);
      setSent(r);
      onSent();
      if (r.status === 'failed') setError(r.error ?? 'No se pudo enviar.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet
      open={job !== null}
      onClose={onClose}
      title="Enviar a la nube"
      footer={
        sent && sent.status !== 'failed' ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Listo
          </button>
        ) : (
          <>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void check()}>
              {busy === 'check' ? 'Comprobando…' : 'Comprobar de nuevo'}
            </button>
            <button type="button" className="btn btn-primary" disabled={busy !== null || !ready?.ok || (agent === 'codex' && env.trim().length < 3)} onClick={() => void send()}>
              {busy === 'send' ? 'Enviando…' : 'Enviar ahora'}
            </button>
          </>
        )
      }
    >
      {job && (
        <>
          <p className="muted small" style={{ marginTop: 0 }}>
            «{job.title}» ({job.projectName}). El agente oficial del proveedor trabaja en sus servidores sobre tu repositorio de GitHub, aunque apagues la PC. Deja el resultado en una rama nueva para que la revises; nunca toca tu rama principal
            ni tu carpeta local. Usa el límite de tu suscripción (sin costo extra), compartido con el uso local.
          </p>
          <div className="field">
            <label className="field-label" htmlFor="cl-agent">
              Agente en la nube
            </label>
            <select id="cl-agent" className="select" style={{ width: '100%' }} value={agent} onChange={(e) => setAgent(e.target.value as CloudAgent)}>
              <option value="claude">Claude (sesión en la nube de Claude Code)</option>
              <option value="codex">Codex (tarea en la nube de Codex)</option>
            </select>
          </div>
          {agent === 'claude' && (
            <p className="muted small">
              Se abrirá una ventana de Claude que crea la sesión y se cierra sola. La primera vez puede pedirte elegir colores (pulsa Enter), mostrar avisos de seguridad (Enter) y preguntar si confías en la carpeta: elige «Yes, I trust this
              folder». Luego ves la sesión en claude.ai/code.
            </p>
          )}
          {agent === 'codex' && (
            <div className="field">
              <label className="field-label" htmlFor="cl-env">
                Entorno de Codex (identificador)
              </label>
              <input id="cl-env" className="input" maxLength={120} value={env} placeholder="Se ve en Codex → Configuración → Entornos" onChange={(e) => setEnv(e.target.value)} />
            </div>
          )}
          {ready && (
            <div className="notice" data-tone={ready.ok ? 'ok' : 'danger'} role="status">
              {ready.ok ? `Listo: ${ready.repo}, rama «${ready.branch}».` : ready.problems.join(' ')}
              {ready.warnings.map((w) => (
                <div key={w} className="small">
                  Aviso: {w}
                </div>
              ))}
            </div>
          )}
          {error && (
            <div className="notice" data-tone="danger" role="alert">
              {error}
            </div>
          )}
          {sent && sent.status !== 'failed' && (
            <div className="notice" data-tone="ok" role="status">
              Enviado a {AGENT[sent.agent]}. Cuando la sesión aparezca en la web, puedes apagar la PC: al volver, la app buscará la rama con el resultado y te avisará en Inicio.
              {sent.sessionUrl && (
                <div>
                  <a href={sent.sessionUrl} target="_blank" rel="noopener noreferrer">
                    Ver la sesión en la web
                  </a>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
