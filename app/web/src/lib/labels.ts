import type { SupervisionMode } from './api';

/** Modos de supervisión (§36) con su explicación para la interfaz. */
export const MODE_INFO: Record<SupervisionMode, { label: string; text: string }> = {
  conversation: { label: 'Conversación', text: 'Solo conversa y responde; no modifica archivos.' },
  learning: { label: 'Aprendizaje', text: 'Avanza paso a paso explicando cada cambio a nivel principiante.' },
  supervised: { label: 'Supervisado', text: 'Pide tu aprobación antes de cada etapa que modifique archivos. Recomendado.' },
  autonomous: { label: 'Autónomo', text: 'Trabaja dentro de los objetivos, permisos y presupuesto que fijes; se detiene ante decisiones o riesgos.' },
  audit: { label: 'Auditoría', text: 'Solo lectura: revisa, detecta problemas y propone cambios sin aplicarlos.' },
};
