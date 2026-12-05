import type { AgentChoice } from '../core/ai/router.ts';
import { getRow, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { createConversation, postUserMessage } from '../workspace/conversations.ts';
import { createProject, ProjectError, updateProject, type Project } from '../workspace/projects.ts';
import { localDate } from './finances.ts';

/**
 * Motor de investigación de negocios (§39). Crea un proyecto de investigación con su carpeta y
 * pide a la IA un informe (`informe.md`) que evalúa cada criterio y separa HECHOS (con fuente y
 * fecha), ESTIMACIONES (con su método) e HIPÓTESIS. La IA solo escribe en la carpeta de ese
 * proyecto; no invierte, no contrata, no se registra en nada ni contacta a nadie.
 * Claude busca en la web con su herramienta oficial (WebSearch, disponible en modo restringido);
 * las demás IA trabajan con lo que saben y deben marcarlo como no verificado.
 */

export const RESEARCH_KINDS = { idea: 'Idea de negocio', market: 'Mercado o sector', company: 'Empresa o competidor', prospects: 'Buscar empresas (posibles clientes)' } as const;
export type ResearchKind = keyof typeof RESEARCH_KINDS;

const CRITERIA: Record<ResearchKind, string[]> = {
  idea: ['Demanda (quién lo necesita y cuánto)', 'Competencia y alternativas actuales', 'Inversión inicial', 'Costos recurrentes', 'Tiempo hasta el primer ingreso', 'Dificultad técnica y comercial', 'Riesgos', 'Legalidad y trámites en Perú', 'Qué se puede automatizar', 'Ingresos potenciales', 'Rentabilidad estimada'],
  market: ['Tamaño y crecimiento', 'Clientes típicos y sus problemas', 'Principales actores y precios', 'Barreras de entrada', 'Tendencias', 'Riesgos', 'Regulación en Perú', 'Oportunidades concretas para una persona o agencia pequeña'],
  prospects: [],
  company: ['Qué hace y a quién vende', 'Presencia digital (web, redes, reseñas)', 'Precios públicos', 'Fortalezas', 'Debilidades u oportunidades de mejora', 'Señales de tamaño y actividad', 'Riesgos de trabajar con ella o contra ella'],
};

/** Prospección (§42): empresas REALES con fuente; solo datos públicos de la empresa, nunca de personas. */
function prospectsPrompt(topic: string, context: string, today: string): string {
  return [
    `Busca empresas reales que encajen con: «${topic}». País de referencia: Perú.`,
    context.trim() ? `Contexto del usuario: ${context.trim()}` : '',
    'Escribe el resultado en el archivo prospectos.md de la carpeta del proyecto (créalo o reemplázalo), con una tabla de hasta 15 empresas:',
    'Empresa | Rubro | Ciudad o distrito | Web (si tiene) | Fuente (URL donde la encontraste) | Señal observada.',
    'En «Señal observada» anota solo lo que se ve en fuentes públicas (por ejemplo, «sin web propia, solo Facebook» o «reseñas que se quejan de no poder reservar»). Si no observaste nada, escribe «sin señal».',
    `Al final, lista las fuentes con su fecha de consulta (${today}).`,
    'Reglas estrictas: solo empresas que aparezcan en una fuente real; no inventes nombres, webs ni deficiencias. No anotes datos de personas (nombres de empleados, teléfonos o correos personales): solo datos públicos de la empresa. No visites paneles, no pruebes formularios y no contactes a nadie.',
    'Al terminar, responde en el chat con cuántas empresas encontraste y las 3 con la señal más clara. El usuario decidirá cuáles registrar como clientes.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function researchPrompt(kind: ResearchKind, topic: string, context: string, today = localDate()): string {
  if (kind === 'prospects') return prospectsPrompt(topic, context, today);
  return [
    `Investiga: «${topic}» (${RESEARCH_KINDS[kind]}). País de referencia: Perú, montos en soles (PEN) salvo que la fuente diga otra moneda.`,
    context.trim() ? `Contexto del usuario: ${context.trim()}` : '',
    `Escribe el resultado en el archivo informe.md de la carpeta del proyecto (créalo o reemplázalo). Estructura:`,
    `1. Resumen (5 líneas como máximo) y veredicto: «vale la pena validar», «dudoso» o «no recomendable», con nivel de confianza (alto, medio o bajo) y por qué.`,
    `2. Tabla con una fila por criterio: Criterio | Hallazgo | Tipo | Fuente. Criterios: ${CRITERIA[kind].join('; ')}.`,
    `   Tipo es exactamente uno de: HECHO (dato publicado, con su fuente), ESTIMACIÓN (cálculo propio: explica el método y los supuestos) o HIPÓTESIS (suposición sin evidencia).`,
    `3. Riesgos y aspectos legales (sin dar asesoría legal definitiva: indica qué consultar y con quién).`,
    `4. Cómo validarlo barato en 1–2 semanas (experimentos concretos, sin invertir dinero).`,
    `5. Fuentes: lista numerada con título, URL y fecha de consulta (${today}).`,
    `Reglas estrictas: no inventes cifras, empresas, precios ni fuentes. Si no encuentras un dato verificable escribe «sin dato verificable». Busca en la web si tienes la herramienta; si no la tienes, dilo al inicio del informe y marca todo lo que no sea conocimiento general como HIPÓTESIS. No inviertas, no compres, no te registres en ningún servicio y no contactes a nadie. Al terminar, responde en el chat con el veredicto y las 3 conclusiones principales.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function startResearch(
  db: Db,
  input: { topic: string; kind: ResearchKind; context?: string; businessId?: string | null; agent?: AgentChoice },
  attachmentsDir: string,
): { project: Project; conversationId: string } {
  const topic = input.topic.trim();
  if (topic.length < 3) throw new ProjectError(400, 'Describe qué quieres investigar.');
  if (!(input.kind in RESEARCH_KINDS)) throw new ProjectError(400, 'Tipo de investigación no válido.');
  let context = (input.context ?? '').trim().slice(0, 2000);
  if (input.businessId) {
    const b = getRow<{ name: string; description: string }>(db, 'SELECT name, description FROM businesses WHERE id = ?', input.businessId);
    if (!b) throw new ProjectError(404, 'El negocio no existe.');
    context = `${context ? `${context}\n` : ''}Es para mi negocio «${b.name}»${b.description ? `: ${b.description}` : ''}.`;
  }
  const project = createProject(db, {
    name: `Investigación: ${topic}`.slice(0, 120),
    kind: 'research',
    description: `${RESEARCH_KINDS[input.kind]}. Resultado en ${input.kind === 'prospects' ? 'prospectos.md' : 'informe.md'}.`,
    instructions: 'Proyecto de investigación de negocios: separa siempre HECHOS (con fuente y fecha), ESTIMACIONES (con método) e HIPÓTESIS. No inventes datos ni fuentes. No inviertas ni contrates nada.',
    createFolder: true,
  });
  // La IA solo puede escribir en la carpeta nueva de este proyecto (el informe): modo autónomo.
  updateProject(db, project.id, { supervisionMode: 'autonomous' });
  const conversation = createConversation(db, project.id, 'Investigación');
  postUserMessage(db, conversation.id, { content: researchPrompt(input.kind, topic, context), agent: input.agent ?? 'claude' }, attachmentsDir);
  audit(db, { actor: 'usuario', action: 'research.start', target: project.id, outcome: 'ok', details: { kind: input.kind, agent: input.agent ?? 'claude' } });
  return { project: { ...project, supervisionMode: 'autonomous' }, conversationId: conversation.id };
}
