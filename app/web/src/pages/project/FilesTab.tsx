import { useCallback, useEffect, useState } from 'react';
import { IconBranch, IconCode, IconExternal, IconFile, IconFolder } from '../../components/icons';
import { EmptyState } from '../../components/ui';
import { api, type DirEntry, type FileView, type GitStatus, type IndexStatus, type Integrations, type Project } from '../../lib/api';
import { formatBytes, timeAgo } from '../../lib/format';
import { VersionsSheet } from './VersionsSheet';

const MAX_LINES = 5000;
const STATUS_LABEL: Record<string, string> = {
  modified: 'Modificado',
  added: 'Añadido',
  deleted: 'Eliminado',
  renamed: 'Renombrado',
  untracked: 'Nuevo',
  conflict: 'Conflicto',
  other: 'Cambio',
};

type Viewing = { type: 'file'; view: FileView } | { type: 'diff'; path: string; diff: string; truncated: boolean } | null;

/** Archivos del proyecto (§38): exploración y lectura; la edición se hace en VS Code. */
export default function FilesTab({ project, integrations }: { project: Project; integrations: Integrations | null }) {
  const [dir, setDir] = useState('');
  const [entries, setEntries] = useState<DirEntry[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [viewing, setViewing] = useState<Viewing>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState<IndexStatus | null>(null);
  const [query, setQuery] = useState('');
  const [versionsOf, setVersionsOf] = useState<string | null>(null);
  const [hits, setHits] = useState<{ path: string; snippet: string; line: number | null }[] | null>(null);
  const [reindexing, setReindexing] = useState(false);

  useEffect(() => {
    api.indexStatus(project.id).then(setIndex, () => undefined);
  }, [project.id]);

  // Búsqueda en el código del proyecto con el índice local (sin IA, sin gastar tokens).
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits(null);
      return;
    }
    const t = window.setTimeout(() => {
      api.codeSearch(project.id, q).then((r) => setHits(r.results), (e: Error) => setError(e.message));
    }, 200);
    return () => window.clearTimeout(t);
  }, [query, project.id]);

  const reindex = async () => {
    setReindexing(true);
    try {
      setIndex((await api.reindex(project.id)).status);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setReindexing(false);
    }
  };

  const loadDir = useCallback(
    async (path: string) => {
      try {
        const r = await api.files(project.id, path);
        setEntries(r.entries);
        setTruncated(r.truncated);
        setDir(r.path === '' ? '' : r.path);
        setError(null);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [project.id],
  );

  const loadGit = useCallback(() => api.git(project.id).then(setGit, () => setGit(null)), [project.id]);

  useEffect(() => {
    void loadDir('');
    void loadGit();
  }, [loadDir, loadGit]);

  // Los cambios guardados en VS Code aparecen sin recargar (refresco ligero con la ventana visible).
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void loadDir(dir);
      void loadGit();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [dir, loadDir, loadGit]);

  const openFile = async (path: string) => {
    try {
      setViewing({ type: 'file', view: await api.file(project.id, path) });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const openDiff = async (path: string) => {
    try {
      const d = await api.gitDiff(project.id, path);
      setViewing({ type: 'diff', ...d });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const crumbs = dir ? dir.split('/') : [];
  const viewedPath = viewing ? (viewing.type === 'file' ? viewing.view.path : viewing.path) : null;

  return (
    <>
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="files">
        <div>
          {git?.isRepo && (
            <div className="group" style={{ marginBottom: 16 }}>
              <div className="row">
                <span className="row-icon">
                  <IconBranch size={15} />
                </span>
                <div className="row-main">
                  <div className="row-title">{git.branch ?? 'Git'}</div>
                  <div className="row-subtitle">
                    {git.error ?? (git.changes.length ? `${git.changes.length} ${git.changes.length === 1 ? 'cambio sin confirmar' : 'cambios sin confirmar'}` : 'Sin cambios pendientes')}
                    {git.ahead ? ` · ${git.ahead} por subir` : ''}
                  </div>
                </div>
              </div>
              {git.changes.slice(0, 30).map((c) => (
                <button key={c.path} type="button" className="row row-link tree-row" style={{ width: '100%', border: 0, background: 'none', textAlign: 'left', font: 'inherit' }} onClick={() => void openDiff(c.path)}>
                  <span className="tree-name mono small">{c.path}</span>
                  <span className="tag">{STATUS_LABEL[c.status] ?? c.code}</span>
                </button>
              ))}
            </div>
          )}

          <div className="code-search">
            <input className="input input-search" type="search" placeholder="Buscar en el código" aria-label="Buscar en el código" value={query} onChange={(e) => setQuery(e.target.value)} />
            <p className="field-help">
              {index ? (index.files ? `Índice: ${index.files} archivos · ${index.languages.map((l) => l.lang).slice(0, 3).join(', ')}` : 'Índice vacío') : 'Comprobando índice…'}
              {' · '}
              <button type="button" className="btn-plain btn btn-sm" disabled={reindexing} onClick={() => void reindex()}>
                {reindexing ? 'Actualizando…' : 'Actualizar índice'}
              </button>
            </p>
          </div>
          {hits && (
            <div className="group" style={{ marginBottom: 16 }} aria-label="Resultados en el código">
              {hits.length === 0 ? (
                <p className="row-empty">Sin coincidencias en el código.</p>
              ) : (
                hits.map((h) => (
                  <button key={h.path} type="button" className="row row-link" style={{ width: '100%', border: 0, background: 'none', textAlign: 'left', font: 'inherit', color: 'inherit', display: 'block' }} onClick={() => void openFile(h.path)}>
                    <span className="row-title mono small" style={{ display: 'block' }}>
                      {h.path}
                      {h.line ? `:${h.line}` : ''}
                    </span>
                    <span className="row-subtitle" style={{ display: 'block' }}>
                      {h.snippet}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}

          <nav className="breadcrumbs" aria-label="Ubicación">
            <button type="button" onClick={() => void loadDir('')}>
              {project.name}
            </button>
            {crumbs.map((c, i) => (
              <span key={i}>
                <span className="muted">/</span>
                <button type="button" onClick={() => void loadDir(crumbs.slice(0, i + 1).join('/'))}>
                  {c}
                </button>
              </span>
            ))}
          </nav>
          <div className="group tree">
            {entries === null ? (
              <p className="row-empty">Cargando…</p>
            ) : entries.length === 0 ? (
              <EmptyState icon={<IconFolder size={22} />} title="Carpeta vacía" text="Los archivos que crees aquí (desde VS Code, el Explorador o los agentes) aparecerán automáticamente." />
            ) : (
              entries.map((e) => (
                <button
                  key={e.path}
                  type="button"
                  className="row row-link"
                  aria-current={viewedPath === e.path}
                  style={{ width: '100%', border: 0, background: undefined, textAlign: 'left', font: 'inherit', color: 'inherit' }}
                  onClick={() => (e.type === 'file' ? void openFile(e.path) : void loadDir(e.path))}
                  title={e.heavy ? 'Carpeta generada o de dependencias: no se vigila' : e.name}
                >
                  {e.type === 'file' ? <IconFile size={15} className="muted" /> : <IconFolder size={15} className={e.heavy ? 'muted' : ''} />}
                  <span className={`tree-name ${e.heavy ? 'muted' : ''}`}>{e.name}</span>
                  {e.size !== null && <span className="row-meta">{formatBytes(e.size)}</span>}
                </button>
              ))
            )}
            {truncated && <p className="row-empty">Se muestran los primeros 2000 elementos.</p>}
          </div>
        </div>

        <div className="group viewer">
          {!viewing ? (
            <EmptyState icon={<IconFile size={22} />} title="Selecciona un archivo" text="Puedes leerlo aquí y abrirlo en Visual Studio Code para editarlo. Los cambios guardados se reflejan solos." />
          ) : (
            <>
              <div className="viewer-header">
                <span className="mono">
                  {viewedPath}
                  {viewing.type === 'file' && <span className="muted"> · {formatBytes(viewing.view.size)} · modificado {timeAgo(viewing.view.modifiedAt)}</span>}
                  {viewing.type === 'diff' && <span className="muted"> · cambios sin confirmar</span>}
                </span>
                <span className="toolbar">
                  {viewing.type === 'file' && git?.isRepo && (
                    <button type="button" className="btn btn-sm" onClick={() => setVersionsOf(viewedPath!)}>
                      Versiones
                    </button>
                  )}
                  {viewing.type === 'file' && (
                    <a className="btn btn-sm" href={`/api/projects/${project.id}/download?path=${encodeURIComponent(viewedPath!)}`} download={viewedPath!.split('/').pop()}>
                      Descargar
                    </a>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => void api.openProject(project.id, 'explorer', viewedPath!).catch((e: Error) => setError(e.message))}>
                    <IconExternal size={12} />
                    Explorador
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!integrations?.vscode.available}
                    onClick={() => void api.openProject(project.id, 'vscode', viewedPath!).catch((e: Error) => setError(e.message))}
                  >
                    <IconCode size={12} />
                    Abrir en VS Code
                  </button>
                </span>
              </div>
              <Content viewing={viewing} projectId={project.id} />
              <VersionsSheet projectId={project.id} path={versionsOf} onClose={() => setVersionsOf(null)} onRestored={() => viewedPath && void openFile(viewedPath)} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

function Content({ viewing, projectId }: { viewing: NonNullable<Viewing>; projectId: string }) {
  if (viewing.type === 'diff') {
    const lines = viewing.diff ? viewing.diff.split('\n').slice(0, MAX_LINES) : ['Sin diferencias.'];
    return (
      <pre className="code" aria-label="Diferencias">
        {lines.map((l, i) => (
          <span key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'diff-add' : l.startsWith('-') && !l.startsWith('---') ? 'diff-del' : undefined}>
            {l || ' '}
          </span>
        ))}
      </pre>
    );
  }
  const v = viewing.view;
  if (v.kind !== 'text') {
    if (v.kind === 'image') return <img className="image-preview" src={`/api/projects/${projectId}/image?path=${encodeURIComponent(v.path)}`} alt={v.path} />;
    if (v.kind === 'binary') return <p className="row-empty">Este archivo no se puede mostrar aquí: usa «Descargar» o ábrelo con su programa.</p>;
    return <p className="row-empty">El archivo supera 1 MB; ábrelo en VS Code para verlo completo.</p>;
  }
  const lines = v.content.split('\n');
  return (
    <pre className="code" aria-label="Contenido">
      {lines.slice(0, MAX_LINES).map((l, i) => (
        <span key={i}>{l || ' '}</span>
      ))}
      {lines.length > MAX_LINES && <span className="muted">… {lines.length - MAX_LINES} líneas más: ábrelo en VS Code.</span>}
    </pre>
  );
}
