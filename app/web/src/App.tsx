import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { api, getConnection, subscribeConnection, type Integrations, type Settings } from './lib/api';
import { matchProject, usePath } from './lib/router';
import { applySidebarCollapsed, applyTheme } from './lib/theme';
import { usePolling } from './lib/usePolling';
import { lazyPage, PageErrorBoundary } from './lib/lazyPage';
import { findNav } from './nav';
import Home from './pages/Home';
import Pending, { NotFound } from './pages/Pending';
import MessagesPage from './pages/Messages';
import MeetingsPage from './pages/Meetings';
import FinancesPage from './pages/Finances';

// Carga bajo demanda (§28): cada módulo se descarga solo al abrirlo.
const SettingsPage = lazyPage(() => import('./pages/Settings'));
const ProjectsPage = lazyPage(() => import('./pages/Projects'));
const ProjectWorkspace = lazyPage(() => import('./pages/project/ProjectWorkspace'));
const AgentsPage = lazyPage(() => import('./pages/Agents'));
const MemoryPage = lazyPage(() => import('./pages/Memory'));
const BusinessesPage = lazyPage(() => import('./pages/Businesses'));
const ClientsPage = lazyPage(() => import('./pages/Clients'));

const HOME_REFRESH_MS = 15_000;
const HIDDEN_HEARTBEAT_MS = 5 * 60_000;

export function App() {
  const path = usePath();
  const connection = useSyncExternalStore(subscribeConnection, getConnection);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const home = usePolling((signal) => api.home(signal), HOME_REFRESH_MS);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  // Cambios hechos por el usuario antes de que lleguen los ajustes guardados: tienen prioridad.
  const earlyPatch = useRef<Partial<Settings>>({});

  useEffect(() => {
    api
      .settings()
      .then((loaded) => {
        const s = { ...loaded, ...earlyPatch.current };
        setSettings(s);
        applyTheme(s.theme);
        applySidebarCollapsed(s.sidebarCollapsed);
      })
      .catch(() => undefined);
    api.integrations().then(setIntegrations, () => undefined);
  }, []);

  // Con la ventana minimizada no se refresca Inicio, pero se avisa de que sigue abierta
  // para que el cierre por inactividad no apague el servidor.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') api.status().catch(() => undefined);
    }, HIDDEN_HEARTBEAT_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Al cambiar de página: cerrar el menú móvil, actualizar el título y llevar el foco al encabezado.
  const nav = findNav(path);
  useEffect(() => {
    setNavOpen(false);
    // El título empieza siempre por "SpookyWorkspace": el lanzador lo usa para encontrar la ventana abierta.
    document.title = nav && nav.path !== '/' ? `SpookyWorkspace · ${nav.label}` : 'SpookyWorkspace';
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.scrollTo({ top: 0 });
    window.requestAnimationFrame(() => mainRef.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }));
  }, [path, nav]);

  const updateSettings = useCallback(async (patch: Partial<Settings>) => {
    // Cambio visual inmediato; el servidor confirma y persiste.
    Object.assign(earlyPatch.current, patch);
    if (patch.theme) applyTheme(patch.theme);
    if (patch.sidebarCollapsed !== undefined) applySidebarCollapsed(patch.sidebarCollapsed);
    setSettings((s) => (s ? { ...s, ...patch } : s));
    try {
      const saved = await api.updateSettings(patch);
      setSettings(saved);
    } catch {
      const fresh = await api.settings().catch(() => null);
      if (fresh) {
        setSettings(fresh);
        applyTheme(fresh.theme);
        applySidebarCollapsed(fresh.sidebarCollapsed);
      }
    }
  }, []);

  if (closed) {
    return (
      <main className="offline">
        <h1 className="page-title">SpookyWorkspace se cerró</h1>
        <p className="muted">El servidor se detuvo y liberó la memoria. Puedes cerrar esta ventana y volver a abrirlo desde su acceso directo.</p>
      </main>
    );
  }

  const collapsed = settings?.sidebarCollapsed ?? document.documentElement.dataset['sidebar'] === 'collapsed';
  const attention = home.data?.attention ?? [];

  const projectId = matchProject(path);
  let page;
  if (path === '/') page = <Home home={home.data} error={home.error} refresh={home.refresh} />;
  else if (path === '/configuracion')
    page = <SettingsPage settings={settings} onUpdate={updateSettings} onHomeChanged={home.refresh} onClosed={() => setClosed(true)} />;
  else if (path === '/proyectos') page = <ProjectsPage projectsRoot={settings?.projectsDefaultRoot ?? 'C:\\SpookyProjects'} />;
  else if (projectId) page = <ProjectWorkspace projectId={projectId} integrations={integrations} />;
  else if (path === '/agentes') page = <AgentsPage settings={settings} onUpdate={updateSettings} />;
  else if (path === '/memoria') page = <MemoryPage />;
  else if (path === '/negocios') page = <BusinessesPage />;
  else if (path === '/clientes') page = <ClientsPage />;
  else if (path === '/mensajes') page = <MessagesPage />;
  else if (path === '/reuniones') page = <MeetingsPage />;
  else if (path === '/finanzas') page = <FinancesPage />;
  else if (nav && nav.availableInPhase !== null) page = <Pending item={nav} />;
  else page = <NotFound />;

  return (
    <div className="app" data-nav-open={navOpen ? 'true' : undefined}>
      <a className="skip-link" href="#main">
        Saltar al contenido
      </a>
      <Topbar navOpen={navOpen} onToggleNav={() => setNavOpen((v) => !v)} attention={attention} />
      <Sidebar path={path} collapsed={collapsed} onToggleCollapsed={() => void updateSettings({ sidebarCollapsed: !collapsed })} />
      <button type="button" className="nav-backdrop" aria-label="Cerrar menú" tabIndex={-1} onClick={() => setNavOpen(false)} />
      <main className="main" id="main" ref={mainRef}>
        <div className={projectId ? 'content content-wide' : 'content'} key={projectId ?? path}>
          {connection === 'session-lost' && (
            <div className="notice" data-tone="warning" role="alert">
              La sesión ya no es válida (la aplicación se reinició). Ábrela de nuevo desde su acceso directo.
            </div>
          )}
          {connection === 'offline' && (
            <div className="notice" data-tone="warning" role="alert">
              No hay conexión con el servidor de SpookyWorkspace. Si lo cerraste, ábrelo de nuevo desde su acceso directo.
            </div>
          )}
          <PageErrorBoundary>
            <Suspense fallback={<p className="row-empty">Cargando…</p>}>{page}</Suspense>
          </PageErrorBoundary>
        </div>
      </main>
    </div>
  );
}
