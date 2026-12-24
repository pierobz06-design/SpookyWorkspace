import { useState } from 'react';
import { SectionHeader } from '../../components/ui';
import { AcademicSection } from './AcademicSection';
import { api, type Project, type SupervisionMode } from '../../lib/api';
import { navigate } from '../../lib/router';
import { MODE_INFO } from '../../lib/labels';

/** Ajustes del proyecto: datos, instrucciones, supervisión, archivo, exportación y retirada. */
export default function ProjectSettingsTab({ project, onChanged }: { project: Project; onChanged: (p: Project) => void }) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [instructions, setInstructions] = useState(project.instructions);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const dirty = name.trim() !== project.name || description !== project.description || instructions !== project.instructions;

  const update = async (patch: Parameters<typeof api.updateProject>[1], ok: string) => {
    setBusy(true);
    setMessage(null);
    try {
      onChanged(await api.updateProject(project.id, patch));
      setMessage({ tone: 'ok', text: ok });
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.removeProject(project.id, confirm);
      navigate('/proyectos');
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message });
      setBusy(false);
    }
  };

  return (
    <>
      {message && (
        <div className="notice" data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}

      {project.kind === 'academic' && <AcademicSection projectId={project.id} />}

      <section className="section" aria-labelledby="ps-general">
        <SectionHeader title="General" id="ps-general" />
        <div className="group" style={{ padding: 16 }}>
          <div className="field">
            <label className="field-label" htmlFor="ps-name">
              Nombre
            </label>
            <input id="ps-name" className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            <span className="field-help">Cambiar el nombre no renombra la carpeta.</span>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ps-desc">
              Descripción
            </label>
            <textarea id="ps-desc" className="textarea" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ps-instr">
              Instrucciones del proyecto
            </label>
            <textarea
              id="ps-instr"
              className="textarea mono"
              style={{ minHeight: 140 }}
              value={instructions}
              maxLength={20000}
              placeholder="Requisitos, tecnologías y versiones exigidas, estilo, restricciones… Los agentes las leerán antes de trabajar."
              onChange={(e) => setInstructions(e.target.value)}
            />
          </div>
          <div className="toolbar" style={{ marginTop: 16, justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!dirty || !name.trim() || busy}
              onClick={() => void update({ name: name.trim(), description, instructions }, 'Cambios guardados.')}
            >
              Guardar cambios
            </button>
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="ps-mode">
        <SectionHeader title="Modo de supervisión" id="ps-mode" note="Se aplicará a los agentes de IA desde la Fase 4" />
        <div className="group" role="radiogroup" aria-labelledby="ps-mode">
          {(Object.keys(MODE_INFO) as SupervisionMode[]).map((m) => (
            <label key={m} className="row row-link" style={{ cursor: 'pointer' }}>
              <input
                type="radio"
                name="supervision"
                checked={project.supervisionMode === m}
                disabled={busy}
                onChange={() => void update({ supervisionMode: m }, `Modo cambiado a ${MODE_INFO[m].label}.`)}
              />
              <span className="row-main">
                <span className="row-title">{MODE_INFO[m].label}</span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {MODE_INFO[m].text}
                </span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="section" aria-labelledby="ps-orch">
        <SectionHeader title="Orquestación de IA" id="ps-orch" />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="ps-team">
                Trabajo en equipo
              </label>
              <div className="row-subtitle">
                En modo Auto, los cambios grandes o delicados los planifica una IA, los hace otra y los revisa una distinta, con hasta dos correcciones. Lo demás lo hace una sola y otra lo revisa si faltan pruebas.
              </div>
            </div>
            <input
              id="ps-team"
              type="checkbox"
              role="switch"
              className="switch"
              checked={project.options.team}
              disabled={busy}
              onChange={(e) => void update({ options: { team: e.target.checked } }, e.target.checked ? 'Trabajo en equipo activado.' : 'Trabajo en equipo desactivado.')}
            />
          </div>
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="ps-review">
                Revisión independiente
              </label>
              <div className="row-subtitle">Otra IA revisa siempre los cambios, también los pequeños o los que pides a una IA concreta. Ninguna IA aprueba su propio trabajo.</div>
            </div>
            <input
              id="ps-review"
              type="checkbox"
              role="switch"
              className="switch"
              checked={project.options.collabReview}
              disabled={busy || !project.path}
              onChange={(e) => void update({ options: { collabReview: e.target.checked } }, e.target.checked ? 'Revisión independiente activada.' : 'Revisión independiente desactivada.')}
            />
          </div>
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="ps-economy">
                Modo económico
              </label>
              <div className="row-subtitle">Menos razonamiento e historial más corto para gastar menos cuota. Útil para preguntas sencillas; para tareas complejas conviene desactivarlo.</div>
            </div>
            <input
              id="ps-economy"
              type="checkbox"
              role="switch"
              className="switch"
              checked={project.options.economy}
              disabled={busy}
              onChange={(e) => void update({ options: { economy: e.target.checked } }, e.target.checked ? 'Modo económico activado.' : 'Modo económico desactivado.')}
            />
          </div>
        </div>
      </section>

      <section className="section" aria-labelledby="ps-data">
        <SectionHeader title="Datos del proyecto" id="ps-data" />
        <div className="group">
          <div className="row">
            <div className="row-main">
              <div className="row-title">Exportar</div>
              <div className="row-subtitle">Proyecto, conversaciones, comandos e historial en un archivo JSON.</div>
            </div>
            <a className="btn" href={`/api/projects/${project.id}/export`} download>
              Exportar
            </a>
          </div>
          <div className="row">
            <div className="row-main">
              <div className="row-title">{project.status === 'archived' ? 'Reactivar' : 'Archivar'}</div>
              <div className="row-subtitle">
                {project.status === 'archived' ? 'Vuelve a la lista de proyectos activos.' : 'Lo oculta de la lista activa y deja de vigilar su carpeta. No borra nada.'}
              </div>
            </div>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void update({ status: project.status === 'archived' ? 'active' : 'archived' }, project.status === 'archived' ? 'Proyecto reactivado.' : 'Proyecto archivado.')}
            >
              {project.status === 'archived' ? 'Reactivar' : 'Archivar'}
            </button>
          </div>
          <div className="row">
            <div className="row-main">
              <label className="row-title" htmlFor="ps-confirm" style={{ color: 'var(--danger)' }}>
                Quitar de SpookyWorkspace
              </label>
              <div className="row-subtitle">
                Elimina conversaciones, adjuntos e historial, y retira el permiso sobre la carpeta. <strong>Los archivos de la carpeta no se borran.</strong> Escribe «{project.name}» para confirmar.
              </div>
            </div>
            <div className="field-row" style={{ flex: '1 1 300px' }}>
              <input id="ps-confirm" className="input" value={confirm} placeholder={project.name} onChange={(e) => setConfirm(e.target.value)} />
              <button type="button" className="btn btn-danger" disabled={confirm.trim() !== project.name || busy} onClick={() => void remove()}>
                Quitar
              </button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
