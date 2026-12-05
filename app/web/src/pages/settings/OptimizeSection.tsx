import { useCallback, useEffect, useState } from 'react';
import { SectionHeader } from '../../components/ui';
import { api, type OptimizeReport } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';
import { navigate } from '../../lib/router';

/**
 * Autooptimización (§23): sugerencias con evidencia real. Solo el mantenimiento de la base se
 * ejecuta desde aquí (con copia previa); todo lo demás lo decides tú en su sección.
 */
export function OptimizeSection() {
  const [report, setReport] = useState<OptimizeReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const load = useCallback(() => api.optimize().then(setReport, (e: Error) => setMessage({ tone: 'danger', text: e.message })), []);
  useEffect(() => {
    void load();
  }, [load]);

  const maintain = async (vacuum: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api.maintain(vacuum);
      setMessage({ tone: 'ok', text: `Mantenimiento hecho en ${Math.round(r.ms / 100) / 10} s. Copia previa: ${r.backup}. Tamaño: ${formatBytes(r.beforeBytes)} → ${formatBytes(r.afterBytes)}.` });
      await load();
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (!report) return null;
  return (
    <section className="section" aria-labelledby="set-optimize">
      <SectionHeader title="Mejoras sugeridas" id="set-optimize" note="Basadas en tu uso real. Nada de seguridad, permisos ni presupuesto cambia sin tu decisión" />
      {message && (
        <div className="notice" data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}
      <div className="group">
        {report.findings.length === 0 ? (
          <p className="row-empty">Todo en orden: no hay mejoras que sugerir con los datos actuales.</p>
        ) : (
          report.findings.map((f) => (
            <div className="row" key={f.id} style={{ flexWrap: 'wrap', gap: 8 }}>
              <span className="row-main">
                <span className="row-title">
                  {f.title} {f.severity === 'warning' && <span className="tag" data-tone="warning">Atención</span>}
                </span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {f.evidence} {f.suggestion}
                </span>
              </span>
              {f.action === 'db.maintain' ? (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void maintain(f.id === 'base-espacio')}>
                  Hacer mantenimiento
                </button>
              ) : (
                f.link && (
                  <button type="button" className="btn btn-sm" onClick={() => navigate(f.link!)}>
                    Revisar
                  </button>
                )
              )}
            </div>
          ))
        )}
        <div className="row">
          <span className="row-main">
            <span className="row-title">Base de datos</span>
            <span className="row-subtitle" style={{ display: 'block' }}>
              {formatBytes(report.db.sizeBytes)} · último mantenimiento: {report.lastMaintenance ? formatDateTime(report.lastMaintenance) : 'nunca'} · se hace solo cada semana, con copia previa.
            </span>
          </span>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void maintain(true)}>
            {busy ? 'Trabajando…' : 'Mantenimiento ahora'}
          </button>
        </div>
      </div>
    </section>
  );
}
