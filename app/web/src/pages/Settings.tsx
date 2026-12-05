import { useCallback, useEffect, useState } from 'react';
import { api, type BackupInfo, type Settings as SettingsData, type SystemStatus, type Theme } from '../lib/api';
import { formatBytes, formatDateTime, formatDuration } from '../lib/format';
import { THEME_OPTIONS } from '../lib/theme';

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
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const load = useCallback(async () => {
    const [s, b] = await Promise.all([api.status(), api.backups()]);
    setStatus(s);
    setBackups(b.backups);
  }, []);

  useEffect(() => {
    load().catch((e: Error) => setMessage({ tone: 'danger', text: e.message }));
  }, [load]);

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

  return (
    <>
      <h1 className="page-title" tabIndex={-1}>
        Configuración
      </h1>
      {message && (
        <div className="notice" data-tone={message.tone === 'danger' ? 'danger' : undefined} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}

      <section className="section" aria-labelledby="appearance-title">
        <h2 className="section-title" id="appearance-title">
          Apariencia
        </h2>
        <div className="setting-row">
          <div>
            <div className="setting-label" id="theme-label">
              Tema
            </div>
            <p className="setting-help">Mixto usa el menú oscuro y el contenido claro. Sistema sigue la configuración de Windows.</p>
          </div>
          <div className="segmented" role="radiogroup" aria-labelledby="theme-label">
            {THEME_OPTIONS.map((o) => (
              <label key={o.value}>
                <input
                  type="radio"
                  name="theme"
                  value={o.value}
                  checked={(settings?.theme ?? 'system') === o.value}
                  onChange={() => void onUpdate({ theme: o.value as Theme })}
                />
                {o.label}
              </label>
            ))}
          </div>
        </div>
      </section>

      <hr className="section-divider" />

      <section className="section" aria-labelledby="operation-title">
        <h2 className="section-title" id="operation-title">
          Funcionamiento
        </h2>
        <div className="setting-row">
          <div>
            <label className="setting-label" htmlFor="idle">
              Liberar memoria al dejar de usarla
            </label>
            <p className="setting-help">Cierra el servidor tras este tiempo sin la ventana abierta. Nunca se cierra con tareas en curso.</p>
          </div>
          <select
            id="idle"
            className="select"
            value={settings?.idleShutdownMinutes ?? 30}
            onChange={(e) => void onUpdate({ idleShutdownMinutes: Number(e.target.value) })}
          >
            {IDLE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="setting-row">
          <div>
            <div className="setting-label">Carpeta de proyectos</div>
            <p className="setting-help">
              Ubicación propuesta para proyectos nuevos: <code>{settings?.projectsDefaultRoot ?? '…'}</code>. Se activa y se puede cambiar en la Fase 3.
            </p>
          </div>
        </div>
      </section>

      <hr className="section-divider" />

      <section className="section" aria-labelledby="security-title">
        <h2 className="section-title" id="security-title">
          Seguridad
        </h2>
        <div className="setting-row">
          <div>
            <div className="setting-label">Parada de emergencia</div>
            <p className="setting-help">
              {status?.emergencyStop
                ? 'Activa: ninguna tarea se ejecuta y las que estaban en curso reciben la orden de detenerse.'
                : 'Detiene de inmediato todas las tareas de los agentes. Se mantiene aunque reinicies, hasta que la reanudes.'}
            </p>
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
      </section>

      <hr className="section-divider" />

      <section className="section" aria-labelledby="backups-title">
        <h2 className="section-title" id="backups-title">
          Copias de seguridad
        </h2>
        <div className="setting-row">
          <div>
            <div className="setting-label">Crear una copia ahora</div>
            <p className="setting-help">Copia verificada de toda la base de datos. Para restaurar una copia, cierra la aplicación y sigue el README.</p>
          </div>
          <button type="button" className="btn" disabled={busy !== null} onClick={() => run('backup', () => api.createBackup(), 'Copia creada y verificada.')}>
            {busy === 'backup' ? 'Creando…' : 'Crear copia'}
          </button>
        </div>
        <div className="setting-row">
          <label className="setting-label" htmlFor="retention">
            Copias a conservar
          </label>
          <select id="retention" className="select" value={settings?.backupsRetention ?? 10} onChange={(e) => void onUpdate({ backupsRetention: Number(e.target.value) })}>
            {RETENTION_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="setting-row">
          {backups === null ? (
            <p className="empty">Cargando…</p>
          ) : backups.length === 0 ? (
            <p className="empty">Aún no hay copias.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Copia</th>
                  <th scope="col">Fecha</th>
                  <th scope="col">Tamaño</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.name}>
                    <td className="mono">{b.name}</td>
                    <td>{formatDateTime(b.createdAt)}</td>
                    <td>{formatBytes(b.sizeBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <hr className="section-divider" />

      <section className="section" aria-labelledby="about-title">
        <h2 className="section-title" id="about-title">
          Acerca de
        </h2>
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
        <div className="setting-row">
          <div>
            <div className="setting-label">Cerrar SpookyWorkspace</div>
            <p className="setting-help">Detiene el servidor y libera la memoria. Vuelve a abrirlo desde su acceso directo.</p>
          </div>
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            onClick={() => {
              setBusy('shutdown');
              api.shutdown().then(onClosed, (e: Error) => {
                setBusy(null);
                setMessage({ tone: 'danger', text: e.message });
              });
            }}
          >
            Cerrar
          </button>
        </div>
      </section>
    </>
  );
}
