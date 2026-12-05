import { useCallback, useEffect, useState } from 'react';
import { IconPlus, IconWallet } from '../components/icons';
import { EmptyState, PageHeader, Sheet } from '../components/ui';
import { api, type Business, type FinanceSummary, type FinEntry, type FinRecurring, type MoneyByCurrency } from '../lib/api';
import { money } from '../lib/labels';
import { EstimatesSection } from './finances/EstimatesSection';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const monthLabel = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('es-PE', { month: 'long', year: 'numeric' });
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shiftMonth = (m: string, delta: number) => {
  const d = new Date(`${m}-15T12:00:00`);
  d.setMonth(d.getMonth() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
/** Importes por moneda, sin convertir (no se inventan tipos de cambio). */
const multi = (m: MoneyByCurrency) => {
  const entries = Object.entries(m).filter(([, v]) => v !== 0);
  return entries.length ? entries.map(([c, v]) => money(v, c)).join(' · ') : money(0);
};
const statusLabel = (e: FinEntry) => (e.status === 'paid' ? (e.kind === 'income' ? 'Cobrado' : 'Pagado') : e.kind === 'income' ? 'Por cobrar' : 'Por pagar');

/** Finanzas (§49): dinero real, sin gráficos decorativos ni conexión bancaria. */
export default function Finances() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [entries, setEntries] = useState<FinEntry[] | null>(null);
  const [recurring, setRecurring] = useState<FinRecurring[]>([]);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [editing, setEditing] = useState<Partial<FinEntry> | null>(null);
  const [newRecurring, setNewRecurring] = useState<Omit<FinRecurring, 'id' | 'active'> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, e, r] = await Promise.all([api.financeSummary(month), api.finEntries(month), api.finRecurring()]);
      setSummary(s);
      setEntries(e.entries);
      setRecurring(r.recurring);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [month]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    api.businesses().then((r) => setBusinesses(r.businesses), () => undefined);
  }, []);

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  const nothing = entries !== null && entries.length === 0 && recurring.length === 0 && summary !== null && !Object.keys(summary.receivable).length && !Object.keys(summary.payable).length;

  return (
    <>
      <PageHeader
        title="Finanzas"
        subtitle="Solo dinero real: lo que cobraste, pagaste y lo que está pendiente. Una venta potencial no cuenta hasta que la cobres."
        actions={
          <>
            <a className="btn" href="/api/finances/export" download>
              Exportar CSV
            </a>
            <button type="button" className="btn btn-primary" onClick={() => setEditing({ kind: 'income', status: 'paid', currency: 'PEN', paidAt: today() })}>
              <IconPlus size={15} />
              Movimiento
            </button>
          </>
        }
      />
      {error && !editing && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}

      <div className="tabs-bar">
        <div className="segmented" role="group" aria-label="Mes">
          <button type="button" aria-label="Mes anterior" onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </button>
          <button type="button" aria-pressed="true" style={{ minWidth: 150 }}>
            {capitalize(monthLabel(month))}
          </button>
          <button type="button" aria-label="Mes siguiente" onClick={() => setMonth(shiftMonth(month, 1))}>
            ›
          </button>
        </div>
      </div>

      {summary && (
        <div className="fin-cards">
          <div className="fin-card">
            <span>Cobrado</span>
            <strong>{multi(summary.income)}</strong>
          </div>
          <div className="fin-card">
            <span>Pagado</span>
            <strong>{multi(summary.expense)}</strong>
          </div>
          <div className="fin-card">
            <span>Resultado del mes</span>
            <strong data-negative={Object.values(summary.net).some((v) => v < 0) || undefined}>{multi(summary.net)}</strong>
          </div>
          <div className="fin-card">
            <span>Por cobrar</span>
            <strong>{multi(summary.receivable)}</strong>
          </div>
          <div className="fin-card">
            <span>Por pagar</span>
            <strong>{multi(summary.payable)}</strong>
          </div>
        </div>
      )}

      {nothing ? (
        <div className="group">
          <EmptyState
            icon={<IconWallet size={22} />}
            title="Aún no hay movimientos"
            text="Registra tus cobros y gastos reales, y tus pagos fijos (hosting, suscripciones de IA, dominio) como recurrentes. Cuando un cliente acepte una cotización, regístrala como cobro pendiente desde la oportunidad."
          >
            <button type="button" className="btn btn-primary" onClick={() => setEditing({ kind: 'income', status: 'paid', currency: 'PEN', paidAt: today() })}>
              Registrar movimiento
            </button>
          </EmptyState>
        </div>
      ) : (
        <>
          {summary && (summary.overdue.length > 0 || summary.upcoming.length > 0) && (
            <>
              <h2 className="section-title">Obligaciones y cobros próximos</h2>
              <div className="group">
                {[...summary.overdue, ...summary.upcoming].map((e) => (
                  <div className="row" key={e.id}>
                    <span className="row-main">
                      <span className="row-title">
                        {e.description} {e.dueDate! < today() && <span className="tag" data-tone="warning">Vencido</span>}
                      </span>
                      <span className="row-subtitle" style={{ display: 'block' }}>
                        {statusLabel(e)} · {money(e.amountCents, e.currency)} · vence el {e.dueDate}
                      </span>
                    </span>
                    <button type="button" className="btn btn-sm" onClick={() => void act(() => api.markFinPaid(e.id))}>
                      {e.kind === 'income' ? 'Ya lo cobré' : 'Ya lo pagué'}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          <h2 className="section-title">Movimientos</h2>
          <div className="group">
            {entries === null ? (
              <p className="row-empty">Cargando…</p>
            ) : entries.length === 0 ? (
              <p className="row-empty">Sin movimientos en {monthLabel(month)}.</p>
            ) : (
              entries.map((e) => (
                <button key={e.id} type="button" className="row row-link crm-row" onClick={() => setEditing(e)}>
                  <span className="row-main">
                    <span className="row-title">
                      {e.description} <span className="tag">{statusLabel(e)}</span>
                    </span>
                    <span className="row-subtitle" style={{ display: 'block' }}>
                      {[e.category, e.businessName, e.projectName, e.paidAt ? `el ${e.paidAt}` : e.dueDate ? `vence el ${e.dueDate}` : 'sin fecha'].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className={`fin-amount${e.kind === 'expense' ? ' is-expense' : ''}`}>
                    {e.kind === 'expense' ? '−' : '+'}
                    {money(e.amountCents, e.currency)}
                  </span>
                </button>
              ))
            )}
          </div>

          {summary && summary.projects.length > 0 && (
            <>
              <h2 className="section-title">Rentabilidad por proyecto (cobrado − pagado)</h2>
              <div className="group">
                {summary.projects.map((p) => (
                  <div className="row" key={`${p.projectId}-${p.currency}`}>
                    <span className="row-main">
                      <span className="row-title">{p.name}</span>
                      <span className="row-subtitle" style={{ display: 'block' }}>
                        Cobrado {money(p.income, p.currency)} · Pagado {money(p.expense, p.currency)}
                      </span>
                    </span>
                    <span className={`fin-amount${p.profit < 0 ? ' is-expense' : ''}`}>{money(p.profit, p.currency)}</span>
                  </div>
                ))}
              </div>
            </>
          )}

          <EstimatesSection refreshKey={entries?.length ?? 0} />

          {summary && summary.budgets.length > 0 && (
            <>
              <h2 className="section-title">Presupuesto mensual por negocio</h2>
              <div className="group">
                {summary.budgets.map((b) => (
                  <div className="row" key={b.businessId}>
                    <span className="row-main">
                      <span className="row-title">
                        {b.name} {b.spentCents > b.budgetCents && <span className="tag" data-tone="warning">Superado</span>}
                      </span>
                      <span className="row-subtitle" style={{ display: 'block' }}>
                        Gastado {money(b.spentCents)} de {money(b.budgetCents)}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      <h2 className="section-title">Recurrentes</h2>
      <div className="group">
        {recurring.map((r) => (
          <div className="row" key={r.id}>
            <span className="row-main">
              <span className="row-title">{r.description}</span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                {r.kind === 'income' ? 'Ingreso' : 'Gasto'} {r.every === 'monthly' ? 'mensual' : 'anual'} · {money(r.amountCents, r.currency)} · próximo {r.nextDate}
              </span>
            </span>
            <button type="button" className="btn btn-sm btn-danger" onClick={() => window.confirm(`¿Dejar de generar «${r.description}»? Los movimientos ya creados se conservan.`) && void act(() => api.deleteFinRecurring(r.id))}>
              Quitar
            </button>
          </div>
        ))}
        <div className="row">
          <span className="row-main">
            <span className="row-subtitle">Pagos fijos como hosting, dominio o suscripciones de IA: se crean como «por pagar» en su fecha.</span>
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setNewRecurring({ kind: 'expense', amountCents: 0, currency: 'PEN', description: '', category: '', businessId: null, every: 'monthly', nextDate: today() })}>
            Añadir recurrente
          </button>
        </div>
      </div>

      {summary && (
        <p className="field-help" style={{ marginTop: 12 }}>
          Uso de IA este mes: {summary.ai.runs} respuestas. Con tus suscripciones no hay cobro por uso
          {summary.ai.estimatedUsd ? ` (equivalente estimado en API: US$ ${summary.ai.estimatedUsd.toFixed(2)}, no es un gasto real)` : ''}. Registra el costo de las suscripciones como recurrente.
        </p>
      )}

      <EntrySheet entry={editing} businesses={businesses} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), void load())} />

      <Sheet
        open={newRecurring !== null}
        onClose={() => setNewRecurring(null)}
        title="Nuevo recurrente"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setNewRecurring(null)}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!newRecurring?.description.trim() || !newRecurring.amountCents}
              onClick={() => newRecurring && void act(() => api.saveFinRecurring(newRecurring)).then((ok) => ok && setNewRecurring(null))}
            >
              Guardar
            </button>
          </>
        }
      >
        {error && newRecurring && (
          <div className="notice" data-tone="danger" role="alert">
            {error}
          </div>
        )}
        {newRecurring && (
          <>
            <div className="field">
              <label className="field-label" htmlFor="rc-desc">
                Descripción
              </label>
              <input id="rc-desc" className="input" maxLength={300} placeholder="Hosting de clientes" value={newRecurring.description} onChange={(e) => setNewRecurring({ ...newRecurring, description: e.target.value })} />
            </div>
            <div className="field-row" style={{ marginTop: 12 }}>
              <select className="select" aria-label="Tipo" value={newRecurring.kind} onChange={(e) => setNewRecurring({ ...newRecurring, kind: e.target.value as FinRecurring['kind'] })}>
                <option value="expense">Gasto</option>
                <option value="income">Ingreso</option>
              </select>
              <input className="input" aria-label="Importe" type="number" min={0} step="0.01" placeholder="Importe" value={newRecurring.amountCents ? newRecurring.amountCents / 100 : ''} onChange={(e) => setNewRecurring({ ...newRecurring, amountCents: Math.round(Number(e.target.value || 0) * 100) })} />
              <input className="input" aria-label="Moneda" maxLength={3} style={{ width: 80 }} value={newRecurring.currency} onChange={(e) => setNewRecurring({ ...newRecurring, currency: e.target.value.toUpperCase() })} />
              <select className="select" aria-label="Frecuencia" value={newRecurring.every} onChange={(e) => setNewRecurring({ ...newRecurring, every: e.target.value as FinRecurring['every'] })}>
                <option value="monthly">Mensual</option>
                <option value="yearly">Anual</option>
              </select>
              <input className="input" aria-label="Próxima fecha" type="date" value={newRecurring.nextDate} onChange={(e) => setNewRecurring({ ...newRecurring, nextDate: e.target.value })} />
            </div>
          </>
        )}
      </Sheet>
    </>
  );
}

function EntrySheet({ entry, businesses, onClose, onSaved }: { entry: Partial<FinEntry> | null; businesses: Business[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Partial<FinEntry>>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setForm(entry ?? {});
    setError(null);
  }, [entry]);

  const save = async () => {
    setError(null);
    try {
      const body = {
        kind: form.kind,
        status: form.status,
        amountCents: form.amountCents,
        currency: form.currency ?? 'PEN',
        description: form.description,
        category: form.category ?? '',
        businessId: form.businessId ?? null,
        dueDate: form.status === 'pending' ? form.dueDate || null : form.dueDate ?? null,
        paidAt: form.status === 'paid' ? form.paidAt || today() : null,
      };
      await api.saveFinEntry(body, entry?.id);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const valid = Boolean(form.description?.trim() && form.amountCents && form.amountCents > 0);

  return (
    <Sheet
      open={entry !== null}
      onClose={onClose}
      onSubmit={() => valid && void save()}
      title={entry?.id ? 'Editar movimiento' : 'Nuevo movimiento'}
      footer={
        <>
          {entry?.id && (
            <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={() => window.confirm('¿Eliminar este movimiento?') && void api.deleteFinEntry(entry.id!).then(onSaved, (e: Error) => setError(e.message))}>
              Eliminar
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!valid} onClick={() => void save()}>
            Guardar
          </button>
        </>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="segmented" role="group" aria-label="Tipo de movimiento">
        {(
          [
            ['income', 'paid', 'Cobro'],
            ['expense', 'paid', 'Pago'],
            ['income', 'pending', 'Por cobrar'],
            ['expense', 'pending', 'Por pagar'],
          ] as const
        ).map(([k, s, label]) => (
          <button key={label} type="button" aria-pressed={form.kind === k && form.status === s} onClick={() => setForm({ ...form, kind: k, status: s })}>
            {label}
          </button>
        ))}
      </div>
      <div className="field">
        <label className="field-label" htmlFor="fe-desc">
          Descripción
        </label>
        <input id="fe-desc" className="input" maxLength={300} value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Pago de la web de la Clínica Sonrisa" />
      </div>
      <div className="field-row" style={{ marginTop: 12 }}>
        <div className="field" style={{ flex: 2, marginTop: 0 }}>
          <label className="field-label" htmlFor="fe-amount">
            Importe
          </label>
          <input id="fe-amount" className="input" type="number" min={0} step="0.01" value={form.amountCents ? form.amountCents / 100 : ''} onChange={(e) => setForm({ ...form, amountCents: Math.round(Number(e.target.value || 0) * 100) })} />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="fe-cur">
            Moneda
          </label>
          <input id="fe-cur" className="input" maxLength={3} value={form.currency ?? 'PEN'} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
        </div>
        <div className="field" style={{ flex: 2, marginTop: 0 }}>
          <label className="field-label" htmlFor="fe-date">
            {form.status === 'pending' ? 'Vence el' : form.kind === 'income' ? 'Cobrado el' : 'Pagado el'}
          </label>
          <input
            id="fe-date"
            className="input"
            type="date"
            value={(form.status === 'pending' ? form.dueDate : form.paidAt) ?? ''}
            onChange={(e) => setForm(form.status === 'pending' ? { ...form, dueDate: e.target.value } : { ...form, paidAt: e.target.value })}
          />
        </div>
      </div>
      <div className="field-row" style={{ marginTop: 12 }}>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="fe-cat">
            Categoría
          </label>
          <input id="fe-cat" className="input" maxLength={80} value={form.category ?? ''} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Ventas, hosting, herramientas…" />
        </div>
        <div className="field" style={{ flex: 1, marginTop: 0 }}>
          <label className="field-label" htmlFor="fe-biz">
            Negocio
          </label>
          <select id="fe-biz" className="select" style={{ width: '100%' }} value={form.businessId ?? ''} onChange={(e) => setForm({ ...form, businessId: e.target.value || null })}>
            <option value="">Sin negocio</option>
            {businesses.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      </div>
    </Sheet>
  );
}
