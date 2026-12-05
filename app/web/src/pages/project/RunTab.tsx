import { useCallback, useEffect, useRef, useState } from 'react';
import { IconExternal, IconPlay, IconStop, IconTerminal, IconTrash } from '../../components/icons';
import { EmptyState, SectionHeader, StatusDot } from '../../components/ui';
import { api, type CommandRun, type Project, type SavedCommand } from '../../lib/api';
import { timeAgo } from '../../lib/format';

const STATUS_TEXT: Record<CommandRun['status'], string> = {
  running: 'En ejecución',
  succeeded: 'Terminó bien',
  failed: 'Falló',
  stopped: 'Detenido',
  interrupted: 'Interrumpido',
};

/** Ejecución no bloqueante de comandos del proyecto con salida en vivo y vista previa (§38). */
export default function RunTab({ project }: { project: Project }) {
  const [commands, setCommands] = useState<SavedCommand[]>([]);
  const [runs, setRuns] = useState<CommandRun[] | null>(null);
  const [selected, setSelected] = useState<CommandRun | null>(null);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [suggested, setSuggested] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const consoleRef = useRef<HTMLPreElement>(null);

  const load = useCallback(async () => {
    const r = await api.commands(project.id);
    setCommands(r.commands);
    setRuns(r.runs);
    return r.runs;
  }, [project.id]);

  useEffect(() => {
    load()
      .then((list) => {
        const first = list[0];
        if (first) void api.run(first.id).then(setSelected);
      })
      .catch((e: Error) => setError(e.message));
    // Sugerencias reales a partir de los scripts de package.json, si existe.
    api
      .file(project.id, 'package.json')
      .then((f) => {
        if (f.kind !== 'text') return;
        const scripts = (JSON.parse(f.content) as { scripts?: Record<string, string> }).scripts ?? {};
        setSuggested(Object.keys(scripts).slice(0, 8).map((s) => `npm run ${s}`));
      })
      .catch(() => undefined);
  }, [project.id, load]);

  // Salida en vivo: se consulta cada segundo solo mientras el comando está en ejecución.
  useEffect(() => {
    if (!selected || selected.status !== 'running') return;
    const timer = window.setInterval(() => {
      void api.run(selected.id).then((r) => {
        setSelected(r);
        if (r.status !== 'running') void load();
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [selected, load]);

  useEffect(() => {
    const el = consoleRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [selected?.output]);

  const start = async (body: { commandId: string } | { command: string; name?: string }) => {
    setError(null);
    try {
      const r = await api.runCommand(project.id, body);
      setSelected(r);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const save = async () => {
    if (!command.trim()) return;
    try {
      await api.addCommand(project.id, name.trim(), command.trim());
      setName('');
      setCommand('');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      <div className="notice" data-tone="warning">
        Los comandos se ejecutan en la carpeta del proyecto con tus permisos de Windows, sin bloquear la aplicación. Ejecuta solo comandos que conozcas.
      </div>

      <section className="section" aria-labelledby="commands-title">
        <SectionHeader title="Comandos" id="commands-title" />
        <div className="group">
          {commands.map((c) => (
            <div key={c.id} className="row">
              <div className="row-main">
                <div className="row-title">{c.name}</div>
                <div className="row-subtitle mono">{c.command}</div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void start({ commandId: c.id })}>
                <IconPlay size={11} />
                Ejecutar
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Eliminar ${c.name}`}
                title="Eliminar"
                onClick={() => void api.removeCommand(c.id).then(load, (e: Error) => setError(e.message))}
              >
                <IconTrash size={15} />
              </button>
            </div>
          ))}
          <div className="row">
            <input className="input" style={{ flex: '0 1 180px' }} placeholder="Nombre (opcional)" aria-label="Nombre del comando" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            <input
              className="input mono"
              style={{ flex: '1 1 260px' }}
              placeholder="npm run dev"
              aria-label="Comando"
              list="suggested-commands"
              value={command}
              maxLength={2000}
              onChange={(e) => setCommand(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && command.trim() && void start({ command: command.trim(), ...(name.trim() ? { name: name.trim() } : {}) })}
            />
            <datalist id="suggested-commands">
              {suggested.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <button type="button" className="btn" disabled={!command.trim()} onClick={() => void save()}>
              Guardar
            </button>
            <button type="button" className="btn btn-primary" disabled={!command.trim()} onClick={() => void start({ command: command.trim(), ...(name.trim() ? { name: name.trim() } : {}) })}>
              <IconPlay size={12} />
              Ejecutar
            </button>
          </div>
        </div>
        {suggested.length > 0 && <p className="field-help" style={{ margin: '8px 4px 0' }}>Sugerencias de package.json: {suggested.join(' · ')}</p>}
      </section>

      <section className="section" aria-labelledby="runs-title">
        <SectionHeader title="Ejecuciones" id="runs-title" />
        {runs === null ? (
          <p className="row-empty">Cargando…</p>
        ) : runs.length === 0 ? (
          <div className="group">
            <EmptyState icon={<IconTerminal size={22} />} title="Aún no has ejecutado nada" text="Ejecuta un comando para ver aquí su salida en vivo, los errores y, si inicia un servidor local, el enlace de vista previa." />
          </div>
        ) : (
          <>
            <div className="group">
              {runs.slice(0, 8).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="row row-link"
                  aria-current={selected?.id === r.id}
                  style={{ width: '100%', border: 0, background: selected?.id === r.id ? 'var(--accent-soft)' : undefined, textAlign: 'left', font: 'inherit', color: 'inherit' }}
                  onClick={() => void api.run(r.id).then(setSelected)}
                >
                  <StatusDot state={r.status} label={STATUS_TEXT[r.status]} />
                  <span className="row-main">
                    <span className="row-title mono small">{r.command}</span>
                    <span className="row-subtitle" style={{ display: 'block' }}>
                      {STATUS_TEXT[r.status]}
                      {r.exitCode !== null && r.status === 'failed' ? ` (código ${r.exitCode})` : ''}
                    </span>
                  </span>
                  <span className="row-meta">{timeAgo(r.startedAt)}</span>
                </button>
              ))}
            </div>

            {selected && (
              <div className="section">
                <div className="section-header">
                  <h3 className="section-title mono small">{selected.command}</h3>
                  <span className="toolbar">
                    {selected.previewUrls.map((u) => (
                      <a key={u} className="btn btn-sm" href={u} target="_blank" rel="noopener noreferrer">
                        <IconExternal size={12} />
                        Vista previa {u.replace(/^https?:\/\//, '')}
                      </a>
                    ))}
                    {selected.status === 'running' && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => void api.stopRun(selected.id)}>
                        <IconStop size={11} />
                        Detener
                      </button>
                    )}
                  </span>
                </div>
                <pre className="console" ref={consoleRef} aria-label="Salida del comando" aria-live="polite">
                  {selected.output}
                </pre>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
