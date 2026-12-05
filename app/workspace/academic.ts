import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, type Db } from '../core/db/database.ts';
import { getProject, ProjectError } from './projects.ts';

/**
 * Proyectos académicos (§37): curso, requisitos del profesor (tecnologías y versiones), rúbrica y
 * entregas con fecha. La IA recibe reglas fijas: respetar los requisitos, no inventar bibliografía
 * ni resultados y explicar a nivel principiante para que el estudiante pueda defender su trabajo.
 */

export interface AcademicProfile {
  course: string;
  requirements: string;
  rubric: string;
  deliveries: Delivery[];
}

export interface Delivery {
  id: string;
  title: string;
  dueDate: string;
  doneAt: string | null;
}

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function requireAcademic(db: Db, projectId: string): void {
  if (getProject(db, projectId).kind !== 'academic') throw new ProjectError(400, 'Solo los proyectos académicos tienen curso, rúbrica y entregas.');
}

export function getAcademic(db: Db, projectId: string): AcademicProfile {
  const p = getRow<{ course: string; requirements: string; rubric: string }>(db, 'SELECT course, requirements, rubric FROM academic_profiles WHERE project_id = ?', projectId);
  const deliveries = getRows<{ id: string; title: string; due_date: string; done_at: string | null }>(db, 'SELECT * FROM academic_deliveries WHERE project_id = ? ORDER BY done_at IS NOT NULL, due_date', projectId).map((d) => ({
    id: d.id,
    title: d.title,
    dueDate: d.due_date,
    doneAt: d.done_at,
  }));
  return { course: p?.course ?? '', requirements: p?.requirements ?? '', rubric: p?.rubric ?? '', deliveries };
}

export function saveAcademic(db: Db, projectId: string, input: { course?: string; requirements?: string; rubric?: string }): AcademicProfile {
  requireAcademic(db, projectId);
  const c = getAcademic(db, projectId);
  run(
    db,
    `INSERT INTO academic_profiles (project_id, course, requirements, rubric, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET course = excluded.course, requirements = excluded.requirements, rubric = excluded.rubric, updated_at = excluded.updated_at`,
    projectId,
    (input.course ?? c.course).trim().slice(0, 200),
    (input.requirements ?? c.requirements).trim().slice(0, 8000),
    (input.rubric ?? c.rubric).trim().slice(0, 12000),
    new Date().toISOString(),
  );
  return getAcademic(db, projectId);
}

export function addDelivery(db: Db, projectId: string, input: { title: string; dueDate: string }): AcademicProfile {
  requireAcademic(db, projectId);
  if (!input.title.trim()) throw new ProjectError(400, 'La entrega necesita un nombre.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) throw new ProjectError(400, 'Fecha de entrega no válida.');
  run(db, 'INSERT INTO academic_deliveries (id, project_id, title, due_date, created_at) VALUES (?, ?, ?, ?, ?)', randomUUID(), projectId, input.title.trim().slice(0, 200), input.dueDate, new Date().toISOString());
  return getAcademic(db, projectId);
}

export function setDeliveryDone(db: Db, id: string, done: boolean): void {
  if (!getRow(db, 'SELECT 1 FROM academic_deliveries WHERE id = ?', id)) throw new ProjectError(404, 'La entrega no existe.');
  run(db, 'UPDATE academic_deliveries SET done_at = ? WHERE id = ?', done ? new Date().toISOString() : null, id);
}

export function deleteDelivery(db: Db, id: string): void {
  if (!getRow(db, 'SELECT 1 FROM academic_deliveries WHERE id = ?', id)) throw new ProjectError(404, 'La entrega no existe.');
  run(db, 'DELETE FROM academic_deliveries WHERE id = ?', id);
}

/** Entregas pendientes vencidas o que vencen en los próximos 3 días (para Inicio). */
export function upcomingDeliveries(db: Db, now = new Date()): (Delivery & { projectId: string; projectName: string })[] {
  const limit = localDate(new Date(now.getTime() + 3 * 86_400_000));
  return getRows<{ id: string; title: string; due_date: string; project_id: string; project_name: string }>(
    db,
    `SELECT d.id, d.title, d.due_date, d.project_id, p.name AS project_name FROM academic_deliveries d JOIN projects p ON p.id = d.project_id
      WHERE d.done_at IS NULL AND d.due_date <= ? AND p.status = 'active' ORDER BY d.due_date LIMIT 10`,
    limit,
  ).map((d) => ({ id: d.id, title: d.title, dueDate: d.due_date, doneAt: null, projectId: d.project_id, projectName: d.project_name }));
}

export const ACADEMIC_RULES = [
  'Es un trabajo académico del usuario. Reglas:',
  '- Respeta exactamente los requisitos del profesor: tecnologías, versiones, formato, extensión y estructura. Si algo choca con ellos, avisa en lugar de cambiarlo.',
  '- No inventes bibliografía, citas, autores, datos ni resultados de experimentos. Si hace falta una fuente, indica qué buscar y márcalo como «por verificar».',
  '- Explica el código y las decisiones a nivel principiante, paso a paso, para que el usuario pueda entenderlo y defenderlo ante el profesor.',
  '- Si se pide revisar contra la rúbrica, evalúa criterio por criterio y di qué falta para la nota máxima.',
].join('\n');

/** Bloque para las instrucciones de la IA en proyectos académicos (recortado para ahorrar tokens). */
export function academicContext(db: Db, projectId: string, now = new Date()): string {
  const a = getAcademic(db, projectId);
  const today = localDate(now);
  const pending = a.deliveries.filter((d) => !d.doneAt);
  return [
    ACADEMIC_RULES,
    a.course ? `Curso: ${a.course}` : '',
    a.requirements ? `Requisitos del profesor:\n${a.requirements.slice(0, 4000)}` : '',
    a.rubric ? `Rúbrica de evaluación:\n${a.rubric.slice(0, 6000)}` : '',
    pending.length ? `Entregas pendientes (hoy es ${today}):\n${pending.map((d) => `- ${d.title}: ${d.dueDate}${d.dueDate < today ? ' (VENCIDA)' : ''}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
