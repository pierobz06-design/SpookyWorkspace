import { useEffect, useState } from 'react';
import { Sheet } from '../../components/ui';
import { api, type FileVersion, type VersionView } from '../../lib/api';
import { formatBytes, formatDateTime } from '../../lib/format';

/**
 * Versiones de un archivo (§31): historial de Git, vista previa y restauración con confirmación.
 * Antes de restaurar se guarda una copia de lo actual: «Deshacer» la recupera.
 */
export function VersionsSheet({ projectId, path, onClose, onRestored }: { projectId: string; path: string | null; onClose: () => void; onRestored: () => void }) {
  const [versions, setVersions] = useState<FileVersion[] | null>(null);
  const [selected, setSelected] = useState<VersionView | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ sha: string; undoId: string | null } | null>(null);

  useEffect(() => {
    setVersions(null);
    setSelected(null);
    setConfirming(false);
    setDone(null);
    setError(null);
    if (path) api.versions(projectId, path).then((r) => setVersions(r.versions), (e: Error) => setError(e.message));
  }, [projectId, path]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const footer = selected ? (
    <>
      <button type="button" className="btn" style={{ marginRight: 'auto' }} onClick={() => (setSelected(null), setConfirming(false))}>
        Volver a la lista
      </button>
      {!confirming ? (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setConfirming(true)}>
          Restaurar esta versión
        </button>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              const r = await api.restoreVersion(projectId, selected.version.sha, path!);
              setDone({ sha: r.restoredFrom.sha, undoId: r.undoId });
              setSelected(null);
              setConfirming(false);
              onRestored();
            })
          }
        >
          {busy ? 'Restaurando…' : 'Sí, restaurar'}
        </button>
      )}
    </>
  ) : (
    <button type="button" className="btn" onClick={onClose}>
      Cerrar
    </button>
  );

  return (
    <Sheet open={path !== null} onClose={onClose} title={`Versiones de ${path?.split('/').pop() ?? ''}`} footer={footer}>
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      {done && (
        <div className="notice" data-tone="ok" role="status">
          Archivo restaurado a la versión {done.sha.slice(0, 7)}. Lo que tenías antes quedó guardado.{' '}
          {done.undoId && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await api.undoRestore(projectId, done.undoId!);
                  setDone(null);
                  onRestored();
                })
              }
            >
              Deshacer
            </button>
          )}
        </div>
      )}
      {selected ? (
        <>
          <p className="muted small" style={{ marginTop: 0 }}>
            {formatDateTime(selected.version.date)} · {selected.version.author} · «{selected.version.subject}» · {formatBytes(selected.size)}
          </p>
          {confirming && (
            <div className="notice" data-tone="warning" role="alert">
              El archivo actual se reemplazará por esta versión. Se guardará una copia de lo que tienes ahora y podrás deshacerlo.
            </div>
          )}
          {selected.binary ? <p className="row-empty">Versión binaria: no se puede mostrar aquí, pero sí restaurar.</p> : <pre className="code" style={{ maxHeight: 360, overflow: 'auto' }}>{selected.content}</pre>}
        </>
      ) : versions === null ? (
        !error && <p className="row-empty">Cargando…</p>
      ) : versions.length === 0 ? (
        <p className="row-empty">Este archivo aún no tiene versiones confirmadas en Git.</p>
      ) : (
        <div className="group">
          {versions.map((v) => (
            <button key={v.sha} type="button" className="row row-link crm-row" disabled={busy} onClick={() => void act(async () => setSelected(await api.version(projectId, v.sha, path!)))}>
              <span className="row-main">
                <span className="row-title">{v.subject || '(sin mensaje)'}</span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {formatDateTime(v.date)} · {v.author} · <span className="mono">{v.sha.slice(0, 7)}</span>
                  {v.path !== path ? ` · antes: ${v.path}` : ''}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
