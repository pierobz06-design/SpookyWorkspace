import { useCallback, useEffect, useState } from 'react';
import { Sheet } from '../../components/ui';
import { api, type ProjectEstimate, type WorkLog } from '../../lib/api';
import { money } from '../../lib/labels';

const hours = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

function Deviation({ value }: { value: number | null }) {
  if (value === null) return null;
  const tone = value > 15 ? 'warning' : undefined;
  return (
    <span className="tag" data-tone={tone}>
      {value > 0 ? '+' : ''}
      {value} %
    </span>
  );
}

/**
 * Estimado frente a real (§47): por cada proyecto con cotización aceptada, horas y costo estimados
 * contra horas registradas y movimientos pagados. El beneficio real no incluye el IGV cobrado.
 */
export function EstimatesSection({ refreshKey }: { refreshKey: number }) {
  const [estimates, setEstimates] = useState<ProjectEstimate[]>([]);
  const [logging, setLogging] = useState<ProjectEstimate | null>(null);
  const [logs, setLogs] = useState<WorkLog[]>([]);
  const [form, setForm] = useState({ date: '', h: '', m: '', note: '' });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.estimates().then((r) => setEstimates(r.estimates), () => undefined), []);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);
  useEffect(() => {
    setError(null);
    setForm({ date: new Date().toLocaleDateString('en-CA'), h: '', m: '', note: '' });
    if (logging) api.workLogs(logging.projectId).then((r) => setLogs(r.logs), () => setLogs([]));
  }, [logging]);

  if (!estimates.length) return null;
  const minutes = (Number(form.h) || 0) * 60 + (Number(form.m) || 0);

  return (
    <>
      <h2 className="section-title">Estimado frente a real</h2>
      <div className="group">
        {estimates.map((e) => (
          <div className="row" key={e.projectId} style={{ flexWrap: 'wrap', gap: 8 }}>
            <span className="row-main">
              <span className="row-title">
                {e.projectName} <span className="muted small">· {e.quoteCode}</span>
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                Horas: {hours(e.estimated.hours)} estimadas · {hours(e.real.hours)} reales <Deviation value={e.deviation.hoursPct} />
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                Costo: {money(e.estimated.costCents, e.currency)} estimado · {money(e.real.costCents, e.currency)} real <Deviation value={e.deviation.costPct} />
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                Precio {money(e.estimated.priceCents, e.currency)} · cobrado {money(e.real.collectedCents, e.currency)}
                {e.igv ? ` (${money(e.real.collectedNetCents, e.currency)} sin IGV)` : ''}
                {e.real.pendingCents ? ` · por cobrar ${money(e.real.pendingCents, e.currency)}` : ''}
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                Beneficio: {money(e.estimated.profitCents, e.currency)} estimado · {money(e.real.profitCents, e.currency)} real{e.settled ? '' : ' (hasta ahora)'}
              </span>
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setLogging(e)}>
              Registrar horas
            </button>
          </div>
        ))}
      </div>
      <p className="muted small">El costo real valora tus horas al costo por hora de la cotización ({estimates[0] ? money(estimates[0].hourlyCostCents, estimates[0].currency) : ''}/h en la primera) más los gastos pagados del proyecto.</p>

      <Sheet
        open={logging !== null}
        onClose={() => setLogging(null)}
        title={`Horas trabajadas · ${logging?.projectName ?? ''}`}
        footer={
          <button
            type="button"
            className="btn btn-primary"
            disabled={minutes < 1 || minutes > 1440}
            onClick={() =>
              void api
                .addWorkLog(logging!.projectId, { date: form.date, minutes, ...(form.note.trim() ? { note: form.note.trim() } : {}) })
                .then(async () => {
                  setForm({ ...form, h: '', m: '', note: '' });
                  setLogs((await api.workLogs(logging!.projectId)).logs);
                  await load();
                })
                .catch((err: Error) => setError(err.message))
            }
          >
            Registrar
          </button>
        }
      >
        {error && (
          <div className="notice" data-tone="danger" role="alert">
            {error}
          </div>
        )}
        <div className="field-row">
          <input className="input" type="date" aria-label="Fecha" value={form.date} onChange={(ev) => setForm({ ...form, date: ev.target.value })} />
          <input className="input" type="number" min={0} max={24} aria-label="Horas" placeholder="Horas" style={{ width: 90 }} value={form.h} onChange={(ev) => setForm({ ...form, h: ev.target.value })} />
          <input className="input" type="number" min={0} max={59} aria-label="Minutos" placeholder="Min" style={{ width: 80 }} value={form.m} onChange={(ev) => setForm({ ...form, m: ev.target.value })} />
        </div>
        <div className="field" style={{ marginTop: 10 }}>
          <input className="input" aria-label="Qué hiciste (opcional)" placeholder="Qué hiciste (opcional)" maxLength={300} value={form.note} onChange={(ev) => setForm({ ...form, note: ev.target.value })} />
        </div>
        {logs.length > 0 && (
          <div className="group" style={{ marginTop: 12 }}>
            {logs.map((l) => (
              <div className="row" key={l.id}>
                <span className="row-main">
                  <span className="row-title">
                    {l.date} · {hours(Math.round((l.minutes / 60) * 100) / 100)}
                  </span>
                  {l.note && <span className="row-subtitle">{l.note}</span>}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void api
                      .deleteWorkLog(l.id)
                      .then(async () => {
                        setLogs((await api.workLogs(logging!.projectId)).logs);
                        await load();
                      })
                      .catch((err: Error) => setError(err.message))
                  }
                >
                  Quitar
                </button>
              </div>
            ))}
          </div>
        )}
      </Sheet>
    </>
  );
}
