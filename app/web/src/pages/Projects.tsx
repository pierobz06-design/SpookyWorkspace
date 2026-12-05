import { useCallback, useEffect, useState } from 'react';
import { IconChevronRight, IconFolder, IconImport, IconPlus } from '../components/icons';
import { EmptyState, KIND_LABELS, KindIcon, PageHeader, Sheet } from '../components/ui';
import { api, type Project, type ProjectKind } from '../lib/api';
import { timeAgo } from '../lib/format';
import { navigate, onLinkClick } from '../lib/router';

const KINDS = Object.entries(KIND_LABELS) as [ProjectKind, string][];

/** Proyectos (§31): solo los creados o importados por el usuario. */
export default function Projects({ projectsRoot }: { projectsRoot: string }) {
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [query, setQuery] = useState('');
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'new' | 'import' | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.projects(status, query.trim() || undefined);
      setProjects(r.projects);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [status, query]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), query ? 150 : 0);
    return () => window.clearTimeout(t);
  }, [load, query]);

  const opened = (p: Project) => navigate(`/proyectos/${p.id}`);
  const isEmpty = projects !== null && projects.length === 0 && !query && status === 'active';

  return (
    <>
      <PageHeader
        title="Proyectos"
        subtitle="Desarrollo, trabajos académicos, investigación y documentos."
        actions={
          <>
            <button type="button" className="btn" onClick={() => setSheet('import')}>
              <IconImport size={15} />
              Importar carpeta
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSheet('new')}>
              <IconPlus size={15} />
              Nuevo proyecto
            </button>
          </>
        }
      />

      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}

      {!isEmpty && (
        <div className="tabs-bar">
          <div className="segmented" role="tablist" aria-label="Estado">
            <button type="button" role="tab" aria-selected={status === 'active'} onClick={() => setStatus('active')}>
              Activos
            </button>
            <button type="button" role="tab" aria-selected={status === 'archived'} onClick={() => setStatus('archived')}>
              Archivados
            </button>
          </div>
          <input className="input input-search" type="search" placeholder="Filtrar proyectos" aria-label="Filtrar proyectos" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      )}

      <div className="group">
        {projects === null ? (
          <p className="row-empty">Cargando…</p>
        ) : isEmpty ? (
          <EmptyState
            icon={<IconFolder size={22} />}
            title="Aún no tienes proyectos"
            text="Crea un proyecto nuevo o vincula una carpeta que ya tengas. Cada proyecto tiene su chat, sus archivos, su historial y su ejecución."
          >
            <button type="button" className="btn" onClick={() => setSheet('import')}>
              Importar carpeta
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setSheet('new')}>
              Nuevo proyecto
            </button>
          </EmptyState>
        ) : projects.length === 0 ? (
          <p className="row-empty">{query ? `Ningún proyecto coincide con "${query}".` : 'No hay proyectos archivados.'}</p>
        ) : (
          projects.map((p) => (
            <a key={p.id} className="row row-link" href={`/proyectos/${p.id}`} onClick={(e) => onLinkClick(e, `/proyectos/${p.id}`)}>
              <span className="row-icon">
                <KindIcon kind={p.kind} />
              </span>
              <span className="row-main">
                <span className="row-title">{p.name}</span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {KIND_LABELS[p.kind]}
                  {p.path ? ` · ${p.path}` : ' · sin carpeta'}
                  {p.folderExists === false ? ' · carpeta no encontrada' : ''}
                </span>
              </span>
              <span className="row-meta">{timeAgo(p.lastOpenedAt ?? p.updatedAt)}</span>
              <IconChevronRight size={14} className="chevron" />
            </a>
          ))
        )}
      </div>

      <NewProjectSheet open={sheet === 'new'} onClose={() => setSheet(null)} onCreated={opened} projectsRoot={projectsRoot} />
      <ImportSheet open={sheet === 'import'} onClose={() => setSheet(null)} onCreated={opened} />
    </>
  );
}

function NewProjectSheet({ open, onClose, onCreated, projectsRoot }: { open: boolean; onClose: () => void; onCreated: (p: Project) => void; projectsRoot: string }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ProjectKind>('software');
  const [description, setDescription] = useState('');
  const [createFolder, setCreateFolder] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName('');
      setDescription('');
      setKind('software');
      setCreateFolder(true);
      setError(null);
    }
  }, [open]);

  useEffect(() => setCreateFolder(kind !== 'research'), [kind]);

  const folderPreview = `${projectsRoot.replace(/[\\/]+$/, '')}\\${name.trim().replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').trim() || '…'}`;

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api.createProject({ name: name.trim(), kind, createFolder, ...(description.trim() ? { description: description.trim() } : {}) });
      onClose();
      onCreated(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onSubmit={() => void submit()}
      title="Nuevo proyecto"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!name.trim() || busy} onClick={() => void submit()}>
            {busy ? 'Creando…' : 'Crear proyecto'}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="field">
        <label className="field-label" htmlFor="np-name">
          Nombre
        </label>
        <input id="np-name" className="input" value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)} placeholder="Por ejemplo: Sistema de reservas" />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="np-kind">
          Tipo
        </label>
        <select id="np-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value as ProjectKind)}>
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="np-desc">
          Descripción <span className="muted">(opcional)</span>
        </label>
        <textarea id="np-desc" className="textarea" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} placeholder="Objetivo, requisitos o contexto inicial" />
      </div>
      <div className="field">
        <div className="row" style={{ padding: 0, minHeight: 0 }}>
          <div className="row-main">
            <label className="field-label" htmlFor="np-folder">
              Crear carpeta del proyecto
            </label>
            <div className="field-help mono">{createFolder ? folderPreview : 'Sin carpeta: solo conversación e investigación.'}</div>
          </div>
          <input id="np-folder" type="checkbox" role="switch" className="switch" checked={createFolder} onChange={(e) => setCreateFolder(e.target.checked)} />
        </div>
        <p className="field-help">Se crea una carpeta vacía. La estructura y las tecnologías se deciden después, cuando estén claros los requisitos.</p>
      </div>
    </Sheet>
  );
}

function ImportSheet({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (p: Project) => void }) {
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ProjectKind>('software');
  const [busy, setBusy] = useState<'pick' | 'import' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPath('');
      setName('');
      setKind('software');
      setError(null);
    }
  }, [open]);

  const pick = async () => {
    setBusy('pick');
    try {
      const r = await api.pickFolder(path || undefined);
      if (r.path) {
        setPath(r.path);
        if (!name) setName(r.path.split(/[\\/]/).filter(Boolean).pop() ?? '');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    if (!path.trim() || busy) return;
    setBusy('import');
    setError(null);
    try {
      const p = await api.importProject({ path: path.trim(), kind, ...(name.trim() ? { name: name.trim() } : {}) });
      onClose();
      onCreated(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      onSubmit={() => void submit()}
      title="Importar carpeta"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!path.trim() || busy !== null} onClick={() => void submit()}>
            {busy === 'import' ? 'Importando…' : 'Autorizar e importar'}
          </button>
        </>
      }
    >
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="field">
        <label className="field-label" htmlFor="ip-path">
          Carpeta
        </label>
        <div className="field-row">
          <input id="ip-path" className="input mono" value={path} spellCheck={false} onChange={(e) => setPath(e.target.value)} placeholder="C:\ruta\de\tu\proyecto" />
          <button type="button" className="btn" disabled={busy !== null} onClick={() => void pick()}>
            {busy === 'pick' ? 'Esperando…' : 'Examinar…'}
          </button>
        </div>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="ip-name">
          Nombre <span className="muted">(opcional)</span>
        </label>
        <input id="ip-name" className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Por defecto, el nombre de la carpeta" />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="ip-kind">
          Tipo
        </label>
        <select id="ip-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value as ProjectKind)}>
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p className="field-help" style={{ marginTop: 16 }}>
        Al importar autorizas a SpookyWorkspace a leer esta carpeta y, según el modo de supervisión del proyecto, a modificarla. Tus archivos no se mueven ni se copian. Puedes retirar el permiso
        quitando el proyecto.
      </p>
    </Sheet>
  );
}
