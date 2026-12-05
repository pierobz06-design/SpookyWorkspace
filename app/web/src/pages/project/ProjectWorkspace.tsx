import { Suspense, useCallback, useEffect, useState } from 'react';
import { lazyPage } from '../../lib/lazyPage';
import { IconCode, IconExternal } from '../../components/icons';
import { KIND_LABELS, PageHeader } from '../../components/ui';
import { api, type Integrations, type Project } from '../../lib/api';
import { MODE_INFO } from '../../lib/labels';
import { navigate, useSearch } from '../../lib/router';
import ChatTab from './ChatTab';

const FilesTab = lazyPage(() => import('./FilesTab'));
const RunTab = lazyPage(() => import('./RunTab'));
const HistoryTab = lazyPage(() => import('./HistoryTab'));
const ProjectSettingsTab = lazyPage(() => import('./ProjectSettingsTab'));

type Tab = 'chat' | 'archivos' | 'ejecucion' | 'historial' | 'ajustes';
const TAB_LABELS: Record<Tab, string> = { chat: 'Chat', archivos: 'Archivos', ejecucion: 'Ejecución', historial: 'Historial', ajustes: 'Ajustes' };

export default function ProjectWorkspace({ projectId, integrations }: { projectId: string; integrations: Integrations | null }) {
  const search = useSearch();
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setProject(await api.project(projectId));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId]);

  useEffect(() => {
    setProject(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (project) document.title = `SpookyWorkspace · ${project.name}`;
  }, [project]);

  if (error && !project) {
    return (
      <>
        <PageHeader title="Proyecto" back={{ href: '/proyectos', label: 'Proyectos' }} />
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      </>
    );
  }
  if (!project) return <p className="row-empty">Cargando…</p>;

  const hasFolder = project.path !== null;
  const tabs: Tab[] = hasFolder ? ['chat', 'archivos', 'ejecucion', 'historial', 'ajustes'] : ['chat', 'historial', 'ajustes'];
  const requested = search.get('tab') as Tab | null;
  const tab: Tab = requested && tabs.includes(requested) ? requested : 'chat';
  const setTab = (t: Tab) => navigate(`/proyectos/${project.id}${t === 'chat' ? '' : `?tab=${t}`}`, { replace: true });

  const open = async (target: 'vscode' | 'explorer') => {
    setMessage(null);
    try {
      await api.openProject(project.id, target);
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title={project.name}
        back={{ href: '/proyectos', label: 'Proyectos' }}
        subtitle={
          <span className="toolbar">
            <span className="tag">{KIND_LABELS[project.kind]}</span>
            <span className="tag" title={MODE_INFO[project.supervisionMode].text}>
              {MODE_INFO[project.supervisionMode].label}
            </span>
            {project.status === 'archived' && <span className="tag">Archivado</span>}
          </span>
        }
        actions={
          hasFolder && project.folderExists ? (
            <>
              <button type="button" className="btn" onClick={() => void open('explorer')}>
                <IconExternal size={14} />
                Explorador
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!integrations?.vscode.available}
                title={integrations?.vscode.available ? 'Abrir la carpeta en Visual Studio Code' : 'Visual Studio Code no está instalado'}
                onClick={() => void open('vscode')}
              >
                <IconCode size={14} />
                Abrir en VS Code
              </button>
            </>
          ) : undefined
        }
      />

      {hasFolder && (
        <p className="project-path mono" style={{ marginTop: -12, marginBottom: 18 }}>
          {project.path}
          {project.watching && <span className="tag" title="Los cambios guardados desde VS Code u otras herramientas se registran en el historial">Vigilando cambios</span>}
        </p>
      )}
      {project.folderExists === false && (
        <div className="notice" data-tone="warning" role="alert">
          La carpeta del proyecto ya no existe en {project.path}. Si la moviste, quita el proyecto e impórtalo desde su nueva ubicación (tus conversaciones se pueden exportar antes).
        </div>
      )}
      {message && (
        <div className="notice" data-tone="danger" role="alert">
          {message}
        </div>
      )}

      <div className="tabs-bar">
        <div className="segmented" role="tablist" aria-label="Secciones del proyecto">
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      <Suspense fallback={<p className="row-empty">Cargando…</p>}>
        {tab === 'chat' && <ChatTab project={project} initialConversation={search.get('chat')} />}
        {tab === 'archivos' && <FilesTab project={project} integrations={integrations} />}
        {tab === 'ejecucion' && <RunTab project={project} />}
        {tab === 'historial' && <HistoryTab project={project} />}
        {tab === 'ajustes' && <ProjectSettingsTab project={project} onChanged={setProject} />}
      </Suspense>
    </>
  );
}
