import { useState } from 'react';
import { IconUsers } from '../../components/icons';
import { EmptyState, SectionHeader, Sheet } from '../../components/ui';
import { api, type Prospect } from '../../lib/api';
import { timeAgo } from '../../lib/format';
import { navigate, onLinkClick } from '../../lib/router';
import { usePolling } from '../../lib/usePolling';

const link = (url: string, label: string) => (
  <a href={url} target="_blank" rel="noreferrer noopener" style={{ marginRight: 8 }}>
    {label}
  </a>
);

/** Buscador de clientes: rubro y zona, carencias visibles y una sugerencia. El usuario decide cada negocio. */
export function Finder({ onChanged, onOpenOpportunity }: { onChanged: () => void; onOpenOpportunity: (id: string) => void }) {
  const [running, setRunning] = useState(false);
  const { data, error: loadError, refresh } = usePolling(async (signal) => {
    const r = await api.prospectSearches(signal);
    setRunning(r.searches.some((s) => s.status === 'running'));
    return r;
  }, running ? 2500 : 60_000);
  const [industry, setIndustry] = useState('');
  const [zone, setZone] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [approving, setApproving] = useState<Prospect | null>(null);
  const [form, setForm] = useState({ name: '', district: '', website: '', startDemo: false });
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const search = data?.searches.find((s) => s.id === selected) ?? data?.searches[0];
  const sources = data?.sources;

  const act = async (fn: () => Promise<{ tone: 'ok' | 'danger'; text: string } | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage((await fn()) ?? null);
      await refresh();
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const start = () =>
    act(async () => {
      const s = await api.startProspectSearch(industry.trim(), zone.trim());
      setSelected(s.id);
      setRunning(true);
    });

  const open = (p: Prospect) => {
    // Los datos de Google no se copian: el usuario escribe los suyos.
    setForm(p.origin === 'web' ? { name: p.name, district: p.district, website: p.website, startDemo: false } : { name: '', district: '', website: '', startDemo: false });
    setMessage(null);
    setApproving(p);
  };
  const approve = () => {
    const p = approving;
    if (!p) return;
    void act(async () => {
      const r = await api.approveProspect(p.id, { ...form, name: form.name.trim(), district: form.district.trim(), website: form.website.trim() });
      setApproving(null);
      onChanged();
      if (r.demoError) return { tone: 'danger', text: `Empresa registrada, pero la web demo no empezó: ${r.demoError}` };
      if (r.demo) navigate(`/proyectos/${r.demo.projectId}`);
      return { tone: 'ok', text: 'Empresa y oportunidad registradas en Clientes.' };
    });
  };

  const googleShown = search?.prospects.some((p) => p.mapsUrl) ?? false;
  const canSearch = industry.trim().length >= 2 && zone.trim().length >= 2 && !busy && !running;

  return (
    <>
      {(message ?? loadError) && !approving && (
        <div className="notice" data-tone={message?.tone ?? 'danger'} role={message?.tone === 'ok' ? 'status' : 'alert'}>
          {message?.text ?? loadError}
        </div>
      )}
      <section className="section" aria-labelledby="finder-title">
        <SectionHeader title="Buscar clientes" id="finder-title" />
        <form
          className="group"
          style={{ padding: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (canSearch) void start();
          }}
        >
          <div className="toolbar">
            <input className="input" aria-label="Rubro" placeholder="Rubro, por ejemplo restaurantes" maxLength={120} value={industry} onChange={(e) => setIndustry(e.target.value)} style={{ flex: '1 1 220px' }} />
            <input className="input" aria-label="Zona" placeholder="Zona, por ejemplo Ate, Lima" maxLength={120} value={zone} onChange={(e) => setZone(e.target.value)} style={{ flex: '1 1 220px' }} />
            <button type="submit" className="btn btn-primary" disabled={!canSearch}>
              {running ? 'Buscando…' : 'Buscar'}
            </button>
          </div>
          <p className="row-subtitle" style={{ margin: '10px 0 0' }}>
            {sources && !sources.google && (
              <>
                Sin Google Maps: agrega tu clave en{' '}
                <a href="/configuracion" onClick={(e) => onLinkClick(e, '/configuracion')}>
                  Configuración
                </a>
                .{' '}
              </>
            )}
            {sources && !sources.web && `Gemini no está disponible (${sources.webReason}). `}
            Cada búsqueda gasta una respuesta de Gemini y puede tardar unos minutos.
          </p>
        </form>
      </section>

      <section className="section" aria-labelledby="finder-results">
        <SectionHeader
          title={search ? `${search.industry} en ${search.zone}` : 'Resultados'}
          id="finder-results"
          note={search ? timeAgo(search.createdAt) : ''}
          actions={
            (data?.searches.length ?? 0) > 1 && (
              <select className="select" aria-label="Búsquedas anteriores" value={search?.id ?? ''} onChange={(e) => setSelected(e.target.value)}>
                {data!.searches.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.industry} en {s.zone}
                  </option>
                ))}
              </select>
            )
          }
        />
        {search?.note && (
          <div className="notice" data-tone={search.status === 'failed' ? 'danger' : 'warning'} role="status">
            {search.note}
          </div>
        )}
        <div className="group">
          {!data ? (
            <p className="row-empty">Cargando…</p>
          ) : !search ? (
            <EmptyState icon={<IconUsers size={22} />} title="Aún no has buscado" text="Escribe un rubro y una zona. Verás los negocios encontrados, lo que se les ve pendiente y una sugerencia para cada uno." />
          ) : search.status === 'running' ? (
            <p className="row-empty">Buscando negocios y revisando sus webs…</p>
          ) : search.prospects.length === 0 ? (
            <p className="row-empty">No quedan negocios por decidir en esta búsqueda.</p>
          ) : (
            search.prospects.map((p) => (
              <div key={p.id} className="row prospect-row">
                <div className="row-main">
                  <div className="row-title">
                    {p.name} {p.status === 'approved' && <span className="tag">Aprobado</span>}
                  </div>
                  <div className="row-subtitle">
                    {p.district && <span>{p.district}. </span>}
                    {p.rating !== null && (
                      <span>
                        {p.rating.toFixed(1)} de 5 con {p.ratings} reseñas.{' '}
                      </span>
                    )}
                    {p.website && <>{link(p.website, 'Web')} </>}
                    {p.social && <>{link(p.social, 'Redes')} </>}
                    {p.sourceUrl && <>{link(p.sourceUrl, 'Fuente')} </>}
                    {p.mapsUrl && link(p.mapsUrl, 'Google Maps')}
                  </div>
                  <div className="row-subtitle">{p.gaps.length ? p.gaps.map((g) => g.text).join(' ') : 'No se le ven carencias desde fuera.'}</div>
                  {p.suggestions.map((s) => (
                    <div key={s.type} className="row-subtitle">
                      <span className="tag">Sugerencia</span> {s.label}: {s.reason}.
                    </div>
                  ))}
                </div>
                <div className="row-actions">
                  {p.status === 'approved' ? (
                    p.opportunityId && (
                      <button type="button" className="btn btn-sm" onClick={() => onOpenOpportunity(p.opportunityId!)}>
                        Ver oportunidad
                      </button>
                    )
                  ) : (
                    <>
                      <button type="button" className="btn btn-sm btn-primary" disabled={busy} aria-label={`Aprobar ${p.name}`} onClick={() => open(p)}>
                        Aprobar
                      </button>
                      <button type="button" className="btn btn-sm" disabled={busy} aria-label={`Descartar ${p.name}`} title="No volverá a aparecer" onClick={() => void act(async () => void (await api.discardProspect(p.id)))}>
                        Descartar
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
        <p className="section-note" style={{ marginTop: 8 }}>
          Las sugerencias salen de lo que se ve desde fuera, no son un diagnóstico: confírmalas con el negocio.
          {googleShown && (
            <>
              {' '}
              Datos de <span translate="no">Google Maps</span>, sujetos a sus {link('https://maps.google.com/help/terms_maps/', 'condiciones')}y a su {link('https://policies.google.com/privacy', 'política de privacidad')}. No se guardan: al reiniciar la app hay que volver a buscar.
            </>
          )}
        </p>
      </section>

      <Sheet
        open={approving !== null}
        onClose={() => setApproving(null)}
        onSubmit={approve}
        title="Aprobar negocio"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setApproving(null)}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || form.name.trim().length < 2}>
              Registrar
            </button>
          </>
        }
      >
        {message && (
          <div className="notice" data-tone={message.tone} role="alert">
            {message.text}
          </div>
        )}
        {approving?.origin === 'google' && <p className="row-subtitle">Google no permite guardar sus fichas. Escribe los datos del negocio que hayas confirmado por tu cuenta.</p>}
        {(
          [
            ['name', 'Nombre', 200],
            ['district', 'Distrito', 120],
            ['website', 'Web (vacío si no tiene)', 300],
          ] as const
        ).map(([key, label, max]) => (
          <div className="field" key={key}>
            <label className="field-label" htmlFor={`pr-${key}`}>
              {label}
            </label>
            <input id={`pr-${key}`} className="input" maxLength={max} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
          </div>
        ))}
        <label style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginTop: 12 }}>
          <input type="checkbox" checked={form.startDemo} onChange={(e) => setForm({ ...form, startDemo: e.target.checked })} />
          <span>Empezar la web demo ahora. Trabajan Gemini, Codex y Claude; no se publica nada.</span>
        </label>
      </Sheet>
    </>
  );
}
