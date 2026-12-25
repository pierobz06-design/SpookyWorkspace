import { useCallback, useEffect, useState } from 'react';
import { PageHeader, SectionHeader } from '../components/ui';
import { api, type ApiError, type BackupInfo, type Integrations, type Settings as SettingsData, type SystemStatus, type Theme } from '../lib/api';
import { formatBytes, formatDateTime, formatDuration } from '../lib/format';
import { THEME_OPTIONS } from '../lib/theme';
import { ServiceKeysSection } from './settings/ServiceKeysSection';
import { OptimizeSection } from './settings/OptimizeSection';

interface Props {
  settings: SettingsData | null;
  onUpdate: (patch: Partial<SettingsData>) => Promise<void>;
  onHomeChanged: () => Promise<void>;
  onClosed: () => void;
}

const IDLE_OPTIONS = [
  { value: 0, label: 'Nunca' },
  { value: 15, label: '15 minutos' },
  { value: 30, label: '30 minutos' },
  { value: 60, label: '1 hora' },
  { value: 120, label: '2 horas' },
];
const RETENTION_OPTIONS = [5, 10, 20, 50];

export default function Settings({ settings, onUpdate, onHomeChanged, onClosed }: Props) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [integrations, setIntegrations] = useState<Integrations | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [root, setRoot] = useState('');

  const load = useCallback(async () => {
    const [s, b] = await Promise.all([api.status(), api.backups()]);
    setStatus(s);
    setBackups(b.backups);
  }, []);

  useEffect(() => {
    load().catch((e: Error) => setMessage({ tone: 'danger', text: e.message }));
    api.integrations().then(setIntegrations, () => undefined);
  }, [load]);

  useEffect(() => {
    if (settings) setRoot(settings.projectsDefaultRoot);
  }, [settings]);

  const run = async (key: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      await load();
      if (success) setMessage({ tone: 'ok', text: success });
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const saveRoot = (value: string) =>
    run('root', async () => {
      await api.updateSettings({ projectsDefaultRoot: value });
      await onUpdate({ projectsDefaultRoot: value });
    }, 'Ubicación de proyectos actualizada.');

  return (
    <>
      <PageHeader title="Configuración" />
      {message && (
        <div className="notice" data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}

      <section className="section" aria-labelledby="appearance-title">
        <SectionHeader title="Apariencia" id="appearance-title" />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <div className="row-title" id="theme-label">
                Tema
              </div>
              <div className="row-subtitle">Mixto usa el menú oscuro y el contenido claro. Sistema sigue a Windows.</div>
            </div>
            <div className="segmented" role="radiogroup" aria-labelledby="theme-label">
              {THEME_OPTIONS.map((o) => (
                <label key={o.value}>
                  <input type="radio" name="theme" value={o.value} checked={(settings?.theme ?? 'system') === o.value} onChange={() => void onUpdate({ theme: o.value as Theme })} />
                  {o.label}
                </label>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="projects-title">
        <SectionHeader title="Proyectos y Visual Studio Code" id="projects-title" />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="projects-root">
                Ubicación de proyectos nuevos
              </label>
              <div className="row-subtitle">La carpeta se crea cuando crees tu primer proyecto. No puede ser un disco completo ni una carpeta del sistema.</div>
            </div>
            <div className="field-row" style={{ flex: '1 1 320px' }}>
              <input id="projects-root" className="input mono" value={root} onChange={(e) => setRoot(e.target.value)} spellCheck={false} />
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                onClick={() =>
                  void api.pickFolder(root).then((r) => {
                    if (r.path) {
                      setRoot(r.path);
                      void saveRoot(r.path);
                    }
                  })
                }
              >
                Examinar…
              </button>
              <button type="button" className="btn" disabled={busy !== null || !settings || root.trim() === settings.projectsDefaultRoot} onClick={() => void saveRoot(root.trim())}>
                Guardar
              </button>
            </div>
          </div>
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="vscode-auto">
                Abrir VS Code al crear o importar
              </label>
              <div className="row-subtitle">Solo para proyectos de desarrollo. Si la carpeta ya está abierta, VS Code reutiliza su ventana.</div>
            </div>
            <input
              id="vscode-auto"
              type="checkbox"
              role="switch"
              className="switch"
              checked={settings?.vscodeAutoOpen ?? false}
              disabled={!integrations?.vscode.available}
              onChange={(e) => void onUpdate({ vscodeAutoOpen: e.target.checked })}
            />
          </div>
          <div className="row">
            <div className="row-main">
              <div className="row-title">Herramientas detectadas</div>
              <div className="row-subtitle">
                {integrations
                  ? `Visual Studio Code: ${integrations.vscode.available ? `sí (${integrations.vscode.version ?? 'versión desconocida'})` : 'no encontrado'} · Git: ${integrations.git.available ? `sí (${integrations.git.version})` : 'no encontrado'}`
                  : 'Comprobando…'}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="operation-title">
        <SectionHeader title="Funcionamiento" id="operation-title" />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="idle">
                Liberar memoria al dejar de usarla
              </label>
              <div className="row-subtitle">Cierra el servidor tras este tiempo sin la ventana abierta. Nunca con tareas o comandos en curso.</div>
            </div>
            <select id="idle" className="select" value={settings?.idleShutdownMinutes ?? 30} onChange={(e) => void onUpdate({ idleShutdownMinutes: Number(e.target.value) })}>
              {IDLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <ServiceKeysSection />

      <section className="section" aria-labelledby="security-title">
        <SectionHeader title="Seguridad" id="security-title" />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <div className="row-title">Parada de emergencia</div>
              <div className="row-subtitle">
                {status?.emergencyStop
                  ? 'Activa: ninguna tarea se ejecuta y las que estaban en curso reciben la orden de detenerse.'
                  : 'Detiene de inmediato todas las tareas de los agentes. Se mantiene aunque reinicies, hasta que la reanudes.'}
              </div>
            </div>
            {status?.emergencyStop ? (
              <button type="button" className="btn" disabled={busy !== null} onClick={() => run('resume', async () => { await api.resume(); await onHomeChanged(); }, 'Tareas reanudadas.')}>
                Reanudar
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy !== null || !status}
                onClick={() => run('stop', async () => { await api.emergencyStop('Activada desde Configuración'); await onHomeChanged(); }, 'Parada de emergencia activada.')}
              >
                Activar parada de emergencia
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="backups-title">
        <SectionHeader title="Copias de seguridad" id="backups-title" />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <div className="row-title">Crear una copia ahora</div>
              <div className="row-subtitle">Copia verificada de toda la base de datos. Para restaurar, cierra la aplicación y sigue el README.</div>
            </div>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => run('backup', () => api.createBackup(), 'Copia creada y verificada.')}>
              {busy === 'backup' ? 'Creando…' : 'Crear copia'}
            </button>
          </div>
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="retention">
                Copias a conservar
              </label>
            </div>
            <select id="retention" className="select" value={settings?.backupsRetention ?? 10} onChange={(e) => void onUpdate({ backupsRetention: Number(e.target.value) })}>
              {RETENTION_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          {backups === null ? (
            <p className="row-empty">Cargando…</p>
          ) : backups.length === 0 ? (
            <p className="row-empty">Aún no hay copias.</p>
          ) : (
            backups.map((b) => (
              <div key={b.name} className="row backup-row">
                <div className="row-main">
                  <div className="row-title mono">{b.name}</div>
                </div>
                <span className="row-meta">
                  {formatDateTime(b.createdAt)} · {formatBytes(b.sizeBytes)}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      <OptimizeSection />

      <section className="section" aria-labelledby="about-title">
        <SectionHeader title="Acerca de" id="about-title" />
        <div className="group">
          {status && (
            <dl className="kv">
              <dt>Versión</dt>
              <dd>{status.version}</dd>
              <dt>Entorno</dt>
              <dd>{status.env === 'production' ? 'Producción' : status.env === 'development' ? 'Desarrollo' : 'Pruebas'}</dd>
              <dt>Esquema de datos</dt>
              <dd>v{status.schemaVersion}</dd>
              <dt>En ejecución desde</dt>
              <dd>
                {formatDateTime(status.startedAt)} ({formatDuration(status.uptimeSeconds)})
              </dd>
            </dl>
          )}
          <div className="row">
            <div className="row-main">
              <div className="row-title">Cerrar SpookyWorkspace</div>
              <div className="row-subtitle">Detiene el servidor y libera la memoria. Vuelve a abrirlo desde su acceso directo.</div>
            </div>
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={() => {
                setBusy('shutdown');
                api.shutdown().then(onClosed, (e: ApiError) => {
                  setBusy(null);
                  // El servidor ya se había apagado (p. ej. por inactividad): no hay nada que cerrar.
                  if (e.status === 0) return onClosed();
                  const text = e.status === 401 ? 'Esta ventana es de una sesión anterior: ciérrala y abre SpookyWorkspace desde su acceso directo.' : e.message;
                  setMessage({ tone: 'danger', text });
                  setCloseError(text);
                });
              }}
            >
              Cerrar
            </button>
          </div>
          {closeError && (
            <div className="notice" data-tone="danger" role="alert" style={{ margin: 12 }}>
              {closeError}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
