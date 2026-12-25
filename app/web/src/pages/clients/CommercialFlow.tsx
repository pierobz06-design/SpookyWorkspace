import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type MaterialPhoto, type WebAudit, type Opportunity, type Quote, type QuoteInput, type QuoteTotals, type TeamSummary } from '../../lib/api';
import { money } from '../../lib/labels';
import { navigate } from '../../lib/router';
import { TeamPanel } from '../project/TeamPanel';

/**
 * Flujo comercial dentro de una oportunidad (§41, §46, §47):
 * demo privada (proyecto vinculado) → cotización con motor de precios → propuesta descargable.
 * El cálculo se repite aquí solo para la vista previa; el servidor recalcula y manda.
 */

const QUOTE_STATUS: Record<Quote['status'], string> = { draft: 'Borrador', approved: 'Aprobada', sent: 'Enviada', accepted: 'Aceptada', rejected: 'Rechazada' };

export function previewTotals(q: QuoteInput): QuoteTotals {
  const r = Math.round;
  const hours = q.items.reduce((s, i) => s + (i.hours > 0 ? i.hours : 0), 0);
  const laborCents = r(hours * q.hourlyCostCents);
  const directCents = q.directCosts.reduce((s, c) => s + Math.max(0, r(c.cents)), 0);
  const costCents = laborCents + directCents;
  const contingencyCents = r(costCents * (q.contingencyPct / 100));
  const recommendedCents = r((costCents + contingencyCents) * (1 + q.marginPct / 100));
  const minimumCents = q.minimumCents ?? costCents + contingencyCents;
  const offeredCents = q.offeredCents ?? recommendedCents;
  const igvCents = q.applyIgv ? r(offeredCents * 0.18) : 0;
  return {
    hours,
    laborCents,
    directCents,
    costCents,
    contingencyCents,
    minimumCents,
    recommendedCents,
    offeredCents,
    discountVsRecommendedPct: recommendedCents ? Math.round(((recommendedCents - offeredCents) / recommendedCents) * 1000) / 10 : 0,
    profitCents: offeredCents - costCents,
    igvCents,
    totalCents: offeredCents + igvCents,
    needsApproval: offeredCents < minimumCents,
  };
}

const toSoles = (cents: number | null) => (cents === null ? '' : String(cents / 100));
const toCents = (v: string) => Math.max(0, Math.round(Number(v || 0) * 100));

export function CommercialFlow({ opportunity, onChanged }: { opportunity: Opportunity; onChanged: () => void }) {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [defaults, setDefaults] = useState<QuoteInput | null>(null);
  const [editing, setEditing] = useState<{ id?: string; input: QuoteInput } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const catalogRef = useRef<HTMLInputElement>(null);
  const isEditing = editing !== null;
  useEffect(() => {
    if (isEditing) editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [isEditing]);

  const load = useCallback(() => api.quotes(opportunity.id).then((r) => (setQuotes(r.quotes), setDefaults(r.defaults))), [opportunity.id]);
  useEffect(() => {
    setEditing(null);
    setInfo(null);
    void load().catch((e: Error) => setError(e.message));
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await fn();
      if (ok) setInfo(ok);
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const [template, setTemplate] = useState('none');
  const [templates, setTemplates] = useState<{ id: string; label: string; summary: string }[]>([{ id: 'none', label: 'Sin plantilla', summary: '' }]);
  useEffect(() => {
    api.solutionTemplates().then((r) => setTemplates(r.templates), () => undefined);
  }, []);

  const createDemo = () =>
    act(async () => {
      const p = await api.createDemo(opportunity.id, template);
      setInfo(`Demo privada creada en ${p.path ?? 'un proyecto sin carpeta'}.`);
    });

  const [webAudit, setWebAudit] = useState<WebAudit | null>(null);
  useEffect(() => setWebAudit(null), [opportunity.id]);
  const [round, setRound] = useState(0);
  const [photos, setPhotos] = useState<MaterialPhoto[]>([]);
  const [choosing, setChoosing] = useState(false);
  const loadPhotos = useCallback(() => api.materialPhotos(opportunity.id).then((r) => setPhotos(r.photos), () => setPhotos([])), [opportunity.id]);
  useEffect(() => {
    setChoosing(false);
    void loadPhotos();
  }, [loadPhotos]);
  const [demo, setDemo] = useState<{ team: TeamSummary | null; site: boolean }>({ team: null, site: false });
  useEffect(() => {
    setDemo({ team: null, site: false });
    if (!opportunity.projectId) return;
    const stop = new AbortController();
    let timer: number | undefined;
    const read = () =>
      void api.webDemo(opportunity.id, stop.signal).then(
        (d) => {
          setDemo(d);
          if (d.team && !['done', 'stopped'].includes(d.team.status)) timer = window.setTimeout(read, 5000);
        },
        () => undefined,
      );
    read();
    return () => (stop.abort(), window.clearTimeout(timer));
  }, [opportunity.id, opportunity.projectId, round]);
  const demoBusy = demo.team !== null && !['done', 'stopped'].includes(demo.team.status);
  const startWebDemo = () => {
    if (window.confirm(`La app leerá la web actual del negocio, si tiene; Gemini lo investigará, Codex elegirá una plantilla y escribirá los textos, la app armará la web y Claude la revisará. Gasta de 3 a 7 respuestas de tus suscripciones.${demo.team ? ' La versión actual se guarda en la carpeta versiones.' : ''} ¿Empezar?`)) void act(async () => (await api.startWebDemo(opportunity.id), setRound((n) => n + 1)), 'Web demo en marcha: síguela aquí o en «Abrir demo». No se publica nada.');
  };

  const importCatalog = (file: File | undefined) => {
    if (!file) return;
    void act(async () => {
      let data: unknown;
      try {
        data = JSON.parse(await file.text());
      } catch {
        throw new Error('Ese archivo no es un catálogo JSON de WebCatalog Extractor.');
      }
      imported(await api.importCatalog(opportunity.id, { catalog: data }));
    });
  };
  const imported = (r: { products: number }) => {
    void loadPhotos();
    setInfo(`Material importado: ${r.products} ${r.products === 1 ? 'producto' : 'productos'}. ${opportunity.projectId ? 'Ya está en la carpeta de la demo.' : 'La web demo lo usará.'}`);
  };
  const importFolder = () =>
    act(async () => {
      const { path } = await api.pickFolder();
      if (path) imported(await api.importCatalog(opportunity.id, { folder: path }));
    });

  const save = () =>
    editing &&
    act(async () => {
      await api.saveQuote(opportunity.id, editing.input, editing.id);
      setEditing(null);
    }, 'Cotización guardada.');

  const set = (patch: Partial<QuoteInput>) => editing && setEditing({ ...editing, input: { ...editing.input, ...patch } });
  const t = editing ? previewTotals(editing.input) : null;

  return (
    <section aria-label="Flujo comercial">
      <h3 className="section-title" style={{ marginTop: 18 }}>
        Demo y cotización
      </h3>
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
      <div className="group">
        <div className="row">
          <span className="row-main">
            <span className="row-title">Demo privada</span>
            <span className="row-subtitle" style={{ display: 'block' }}>
              {opportunity.projectId ? 'Proyecto vinculado. Trabaja la demo con tus IA; no se publica ni se envía sin tu aprobación.' : 'Crea un proyecto con carpeta propia para preparar la demo antes de contactar.'}
            </span>
          </span>
          {opportunity.projectId ? (
            <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {demo.site && (
                <button type="button" className="btn" disabled={busy} onClick={() => void act(() => api.openWebDemo(opportunity.id))}>
                  Ver web
                </button>
              )}
              {demo.team && (
                <button type="button" className="btn" disabled={busy || demoBusy} onClick={startWebDemo}>
                  Rehacer web demo
                </button>
              )}
              <button type="button" className="btn" disabled={busy} onClick={() => void act(async () => setWebAudit(await api.webAudit(opportunity.id)))}>
                Auditar web
              </button>
              <button type="button" className="btn" onClick={() => navigate(`/proyectos/${opportunity.projectId}`)}>
                Abrir demo
              </button>
            </span>
          ) : (
            <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <select className="select" aria-label="Plantilla de solución" value={template} onChange={(e) => setTemplate(e.target.value)}>
                {templates.map((t) => (
                  <option key={t.id} value={t.id} title={t.summary}>
                    {t.label}
                  </option>
                ))}
              </select>
              <button type="button" className="btn" disabled={busy} onClick={() => void createDemo()}>
                Crear demo privada
              </button>
              <button type="button" className="btn" disabled={busy} onClick={startWebDemo}>
                Hacer web demo
              </button>
            </span>
          )}
        </div>
        {demo.team && <TeamPanel team={demo.team} />}
        <div className="row">
          <span className="row-main">
            <span className="row-title">Material del negocio</span>
            <span className="row-subtitle" style={{ display: 'block' }}>
              Importa la carpeta para IA que genera WebCatalog Extractor, o solo su catálogo JSON. Sin importar nada, la web demo lee unas páginas de su web. Solo para la demo privada.
            </span>
          </span>
          <input ref={catalogRef} type="file" accept=".json,application/json" aria-label="Archivo del catálogo" hidden onChange={(e) => (importCatalog(e.target.files?.[0]), (e.target.value = ''))} />
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn" disabled={busy} onClick={() => void importFolder()}>
              Importar carpeta
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => catalogRef.current?.click()}>
              Importar JSON
            </button>
            {photos.length > 0 && (
              <button type="button" className="btn" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
                Elegir fotos
              </button>
            )}
          </span>
        </div>
        {choosing && (
          <div className="row">
            <fieldset className="photo-picker">
              <legend>
                Fotos que salen en la web ({photos.filter((p) => !p.hidden).length} de {photos.length}). Desmarca las que no quieras, por ejemplo si se leen nombres de personas.
              </legend>
              <div>
                {photos.map((p) => (
                  <label key={p.file}>
                    <img src={`/api/opportunities/${opportunity.id}/photos/${p.file}`} alt="" loading="lazy" />
                    <span>
                      <input type="checkbox" checked={!p.hidden} onChange={() => setPhotos(photos.map((x) => (x.file === p.file ? { ...x, hidden: !x.hidden } : x)))} /> {p.name}
                    </span>
                  </label>
                ))}
              </div>
              <button type="button" className="btn btn-primary" disabled={busy || demoBusy} onClick={() => void act(async () => (setPhotos((await api.hidePhotos(opportunity.id, photos.filter((p) => p.hidden).map((p) => p.file))).photos), setChoosing(false)), demo.site ? 'Fotos guardadas y web actualizada.' : 'Fotos guardadas.')}>
                Guardar fotos
              </button>
            </fieldset>
          </div>
        )}
        {webAudit && (
          <div className="row">
            <span className="row-main" role="status">
              <span className="row-title">{webAudit.ok ? 'Auditoría web sin errores' : `Auditoría web: ${webAudit.errors.length} por corregir`}</span>
              {[...webAudit.errors, ...webAudit.warnings.map((w) => `Aviso: ${w}`)].map((e) => (
                <span key={e} className="row-subtitle" style={{ display: 'block' }}>
                  {e}
                </span>
              ))}
            </span>
          </div>
        )}
        {quotes.map((q) => (
          <div className="row" key={q.id}>
            <span className="row-main">
              <span className="row-title">
                {q.code} <span className="tag">{QUOTE_STATUS[q.status]}</span>
                {q.totals.needsApproval && q.status === 'draft' && (
                  <span className="tag" data-tone="warning">
                    Bajo el mínimo
                  </span>
                )}
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                {money(q.totals.totalCents, q.input.currency)} · beneficio estimado {money(q.totals.profitCents, q.input.currency)} · {q.totals.hours} h
              </span>
            </span>
            <span className="row-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {(q.status === 'draft' || q.status === 'approved') && (
                <button type="button" className="btn btn-sm" onClick={() => setEditing({ id: q.id, input: q.input })}>
                  Editar
                </button>
              )}
              {q.status === 'draft' && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act(() => api.quoteStatus(q.id, 'approved'), 'Cotización aprobada.')}>
                  Aprobar
                </button>
              )}
              {(q.status === 'draft' || q.status === 'approved') && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act(() => api.quoteStatus(q.id, 'sent'), 'Marcada como enviada.')}>
                  Marcar enviada
                </button>
              )}
              {q.status === 'sent' && (
                <>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act(() => api.quoteStatus(q.id, 'accepted'), '¡Cotización aceptada!')}>
                    Aceptada
                  </button>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act(() => api.quoteStatus(q.id, 'rejected'))}>
                    Rechazada
                  </button>
                </>
              )}
              {q.status === 'accepted' && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act(() => api.receivableFromQuote(q.id, null), 'Cobro pendiente registrado en Finanzas: pasará a ingreso cuando lo cobres.')}>
                  Registrar cobro pendiente
                </button>
              )}
              <a className="btn btn-sm" href={`/api/quotes/${q.id}/proposal`} download>
                Descargar propuesta
              </a>
              {opportunity.projectId && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void act(async () => setInfo(`Propuesta guardada en ${(await api.saveProposal(q.id)).path}`))}>
                  Guardar en el proyecto
                </button>
              )}
              {(q.status === 'draft' || q.status === 'approved' || q.status === 'rejected') && (
                <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => window.confirm(`¿Eliminar ${q.code}?`) && void act(() => api.deleteQuote(q.id))}>
                  Eliminar
                </button>
              )}
            </span>
          </div>
        ))}
        {!editing && defaults && (
          <div className="row">
            <span className="row-main">
              <span className="row-subtitle">{quotes.length ? '¿Otra versión o alcance?' : 'Aún no hay cotizaciones para esta oportunidad.'}</span>
            </span>
            <button type="button" className="btn" onClick={() => setEditing({ input: { ...defaults, scope: defaults.scope || opportunity.need } })}>
              Nueva cotización
            </button>
          </div>
        )}
      </div>

      {editing && t && (
        <div className="quote-editor" aria-label="Editor de cotización" ref={editorRef}>
          <p className="field-label" style={{ marginTop: 14 }}>
            Partidas (horas de trabajo)
          </p>
          {editing.input.items.map((it, i) => (
            <div className="field-row" key={i} style={{ marginBottom: 6 }}>
              <input
                className="input"
                aria-label={`Partida ${i + 1}`}
                style={{ flex: 3 }}
                value={it.description}
                maxLength={300}
                onChange={(e) => set({ items: editing.input.items.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)) })}
              />
              <input
                className="input"
                aria-label={`Horas de la partida ${i + 1}`}
                type="number"
                min={0}
                step="0.5"
                style={{ flex: 1 }}
                value={it.hours}
                onChange={(e) => set({ items: editing.input.items.map((x, j) => (j === i ? { ...x, hours: Math.max(0, Number(e.target.value || 0)) } : x)) })}
              />
              <button type="button" className="btn btn-sm" aria-label={`Quitar partida ${i + 1}`} disabled={editing.input.items.length === 1} onClick={() => set({ items: editing.input.items.filter((_, j) => j !== i) })}>
                Quitar
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-sm" onClick={() => set({ items: [...editing.input.items, { description: '', hours: 1 }] })}>
            Añadir partida
          </button>

          <p className="field-label" style={{ marginTop: 14 }}>
            Costos directos (hosting, dominio, licencias…)
          </p>
          {editing.input.directCosts.map((c, i) => (
            <div className="field-row" key={i} style={{ marginBottom: 6 }}>
              <input
                className="input"
                aria-label={`Costo directo ${i + 1}`}
                style={{ flex: 3 }}
                value={c.description}
                maxLength={300}
                onChange={(e) => set({ directCosts: editing.input.directCosts.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)) })}
              />
              <input
                className="input"
                aria-label={`Importe del costo ${i + 1} (S/)`}
                type="number"
                min={0}
                step="0.01"
                style={{ flex: 1 }}
                value={toSoles(c.cents)}
                onChange={(e) => set({ directCosts: editing.input.directCosts.map((x, j) => (j === i ? { ...x, cents: toCents(e.target.value) } : x)) })}
              />
              <button type="button" className="btn btn-sm" aria-label={`Quitar costo ${i + 1}`} onClick={() => set({ directCosts: editing.input.directCosts.filter((_, j) => j !== i) })}>
                Quitar
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-sm" onClick={() => set({ directCosts: [...editing.input.directCosts, { description: '', cents: 0 }] })}>
            Añadir costo
          </button>

          <div className="field-row" style={{ marginTop: 14 }}>
            <div className="field" style={{ flex: 1, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-hour">
                Tu costo por hora (S/)
              </label>
              <input id="qt-hour" className="input" type="number" min={0} step="0.5" value={toSoles(editing.input.hourlyCostCents || null)} onChange={(e) => set({ hourlyCostCents: toCents(e.target.value) })} />
            </div>
            <div className="field" style={{ flex: 1, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-cont">
                Contingencia (%)
              </label>
              <input id="qt-cont" className="input" type="number" min={0} max={100} value={editing.input.contingencyPct} onChange={(e) => set({ contingencyPct: Number(e.target.value || 0) })} />
            </div>
            <div className="field" style={{ flex: 1, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-margin">
                Margen (%)
              </label>
              <input id="qt-margin" className="input" type="number" min={0} max={500} value={editing.input.marginPct} onChange={(e) => set({ marginPct: Number(e.target.value || 0) })} />
            </div>
          </div>
          <p className="field-help">Tu costo por hora es lo que te cuesta a ti trabajar una hora (tu tiempo, equipo, servicios). No es el precio para el cliente.</p>

          <div className="field-row" style={{ marginTop: 12 }}>
            <div className="field" style={{ flex: 1, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-min">
                Precio mínimo (S/)
              </label>
              <input id="qt-min" className="input" type="number" min={0} step="0.01" placeholder={toSoles(t.costCents + t.contingencyCents)} value={toSoles(editing.input.minimumCents)} onChange={(e) => set({ minimumCents: e.target.value === '' ? null : toCents(e.target.value) })} />
            </div>
            <div className="field" style={{ flex: 1, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-offer">
                Precio ofrecido (S/)
              </label>
              <input id="qt-offer" className="input" type="number" min={0} step="0.01" placeholder={toSoles(t.recommendedCents)} value={toSoles(editing.input.offeredCents)} onChange={(e) => set({ offeredCents: e.target.value === '' ? null : toCents(e.target.value) })} />
            </div>
            <div className="field" style={{ flex: 1, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-maint">
                Mantenimiento (S/ al mes)
              </label>
              <input id="qt-maint" className="input" type="number" min={0} step="0.01" value={toSoles(editing.input.maintenanceMonthlyCents || null)} onChange={(e) => set({ maintenanceMonthlyCents: toCents(e.target.value) })} />
            </div>
          </div>
          <label className="check" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10 }}>
            <input type="checkbox" checked={editing.input.applyIgv} onChange={(e) => set({ applyIgv: e.target.checked })} />
            Sumar IGV (18 %) al total
          </label>

          <div className="quote-summary" role="status" aria-label="Resumen de la cotización">
            <span>Costo: {money(t.costCents)}</span>
            <span>Mínimo: {money(t.minimumCents)}</span>
            <span>Recomendado: {money(t.recommendedCents)}</span>
            <strong>Ofrecido: {money(t.offeredCents)}</strong>
            <span>Beneficio estimado: {money(t.profitCents)}</span>
            {editing.input.applyIgv && <span>IGV: {money(t.igvCents)}</span>}
            <strong>Total para el cliente: {money(t.totalCents)}</strong>
          </div>
          {t.needsApproval && (
            <div className="notice" data-tone="warning" role="alert">
              El precio ofrecido está por debajo del mínimo. Podrás guardarla, pero tendrás que aprobarla expresamente antes de enviarla.
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="qt-scope">
              Alcance (lo que incluye)
            </label>
            <textarea id="qt-scope" className="textarea" maxLength={8000} value={editing.input.scope} onChange={(e) => set({ scope: e.target.value })} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="qt-excl">
              No incluye
            </label>
            <textarea id="qt-excl" className="textarea" maxLength={4000} value={editing.input.exclusions} onChange={(e) => set({ exclusions: e.target.value })} />
          </div>
          <div className="field-row" style={{ marginTop: 12 }}>
            <div className="field" style={{ flex: 3, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-pay">
                Forma de pago
              </label>
              <input id="qt-pay" className="input" maxLength={2000} value={editing.input.paymentTerms} onChange={(e) => set({ paymentTerms: e.target.value })} />
            </div>
            <div className="field" style={{ flex: 1, marginTop: 0 }}>
              <label className="field-label" htmlFor="qt-valid">
                Validez (días)
              </label>
              <input id="qt-valid" className="input" type="number" min={1} max={180} value={editing.input.validDays} onChange={(e) => set({ validDays: Math.round(Number(e.target.value || 1)) })} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              Descartar
            </button>
            <button type="button" className="btn btn-primary" disabled={busy || !editing.input.hourlyCostCents} onClick={() => void save()}>
              Guardar cotización
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
