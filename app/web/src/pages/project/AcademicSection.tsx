import { useCallback, useEffect, useState } from 'react';
import { SectionHeader } from '../../components/ui';
import { api, type AcademicProfile } from '../../lib/api';

/**
 * Datos académicos (§37): lo que la IA debe respetar (requisitos del profesor y rúbrica) y las
 * entregas con fecha, que avisan en Inicio cuando están cerca o vencidas.
 */
export function AcademicSection({ projectId }: { projectId: string }) {
  const [data, setData] = useState<AcademicProfile | null>(null);
  const [form, setForm] = useState({ course: '', requirements: '', rubric: '' });
  const [delivery, setDelivery] = useState({ title: '', dueDate: '' });
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger'; text: string } | null>(null);

  const apply = (a: AcademicProfile) => {
    setData(a);
    setForm({ course: a.course, requirements: a.requirements, rubric: a.rubric });
  };
  const load = useCallback(() => api.academic(projectId).then(apply, (e: Error) => setMessage({ tone: 'danger', text: e.message })), [projectId]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    setMessage(null);
    try {
      await fn();
      await load();
      if (ok) setMessage({ tone: 'ok', text: ok });
    } catch (e) {
      setMessage({ tone: 'danger', text: (e as Error).message });
    }
  };

  if (!data) return null;
  const today = new Date().toLocaleDateString('en-CA');
  const changed = form.course !== data.course || form.requirements !== data.requirements || form.rubric !== data.rubric;

  return (
    <section className="section" aria-labelledby="ps-academic">
      <SectionHeader title="Datos académicos" id="ps-academic" note="La IA los respeta en cada respuesta: no inventa bibliografía ni resultados y explica para que puedas defender tu trabajo" />
      {message && (
        <div className="notice" data-tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'}>
          {message.text}
        </div>
      )}
      <div className="group" style={{ padding: 16 }}>
        <div className="field">
          <label className="field-label" htmlFor="ac-course">
            Curso
          </label>
          <input id="ac-course" className="input" maxLength={200} value={form.course} onChange={(e) => setForm({ ...form, course: e.target.value })} />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="ac-req">
            Requisitos del profesor (tecnologías y versiones, formato, extensión…)
          </label>
          <textarea id="ac-req" className="textarea" maxLength={8000} value={form.requirements} onChange={(e) => setForm({ ...form, requirements: e.target.value })} />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="ac-rubric">
            Rúbrica de evaluación (pégala aquí)
          </label>
          <textarea id="ac-rubric" className="textarea" maxLength={12000} value={form.rubric} onChange={(e) => setForm({ ...form, rubric: e.target.value })} />
        </div>
        <button type="button" className="btn btn-primary" disabled={!changed} onClick={() => void act(() => api.saveAcademic(projectId, form), 'Datos académicos guardados.')}>
          Guardar datos académicos
        </button>
      </div>

      <h3 className="section-title">Entregas</h3>
      <div className="group">
        {data.deliveries.map((d) => (
          <div className="row" key={d.id}>
            <input type="checkbox" aria-label={`Entregada: ${d.title}`} checked={Boolean(d.doneAt)} onChange={(e) => void act(() => api.setDeliveryDone(d.id, e.target.checked))} />
            <span className="row-main">
              <span className="row-title" style={d.doneAt ? { textDecoration: 'line-through' } : undefined}>
                {d.title}
              </span>
              <span className="row-subtitle">
                {d.dueDate}
                {!d.doneAt && d.dueDate < today ? ' · vencida' : !d.doneAt && d.dueDate === today ? ' · hoy' : ''}
              </span>
            </span>
            <button type="button" className="btn btn-sm" onClick={() => void act(() => api.deleteDelivery(d.id))}>
              Quitar
            </button>
          </div>
        ))}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <input className="input" aria-label="Nombre de la entrega" placeholder="Ej.: Avance 1 del informe" maxLength={200} style={{ flex: 1, minWidth: 180 }} value={delivery.title} onChange={(e) => setDelivery({ ...delivery, title: e.target.value })} />
          <input className="input" type="date" aria-label="Fecha de entrega" value={delivery.dueDate} onChange={(e) => setDelivery({ ...delivery, dueDate: e.target.value })} />
          <button
            type="button"
            className="btn btn-sm"
            disabled={!delivery.title.trim() || !delivery.dueDate}
            onClick={() => void act(() => api.addDelivery(projectId, delivery).then(() => setDelivery({ title: '', dueDate: '' })))}
          >
            Añadir entrega
          </button>
        </div>
      </div>
    </section>
  );
}

/** Atajos del chat para proyectos académicos: rellenan el mensaje (el usuario lo revisa antes de enviar). */
export const ACADEMIC_SHORTCUTS: { label: string; text: string }[] = [
  { label: 'Revisar con la rúbrica', text: 'Revisa mi trabajo criterio por criterio contra la rúbrica y dime qué me falta para la nota máxima, en orden de importancia.' },
  { label: 'Explícame para defenderlo', text: 'Explícame paso a paso, como a un principiante, cómo funciona mi trabajo y por qué se hizo así, para poder defenderlo ante el profesor.' },
  { label: 'Preguntas de práctica', text: 'Hazme 10 preguntas que el profesor podría hacerme sobre este trabajo, de fácil a difícil. Espera mis respuestas y corrígelas una por una.' },
  { label: 'Guion de exposición', text: 'Prepara un guion para exponer este trabajo en 5 minutos: introducción, puntos clave, demostración y cierre, con frases sencillas.' },
];
