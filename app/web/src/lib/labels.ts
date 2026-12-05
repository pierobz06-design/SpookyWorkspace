import type { Stage, SupervisionMode } from './api';

/** Estados del CRM (§43), en orden. */
export const STAGE_LABELS: Record<Stage, string> = {
  identified: 'Identificado',
  research: 'En investigación',
  qualified: 'Calificado',
  contact_authorized: 'Contacto autorizado',
  contacted: 'Contactado',
  interested: 'Interesado',
  proposal: 'Propuesta',
  negotiation: 'Negociación',
  meeting_pending: 'Reunión pendiente',
  accepted: 'Aceptado',
  rejected: 'Rechazado',
  active_client: 'Cliente activo',
};

export const CONSENT_LABELS = { unknown: 'Sin consentimiento', granted: 'Consentimiento registrado', denied: 'No dio consentimiento', withdrawn: 'Retiró el consentimiento' } as const;

export function money(cents: number | null, currency = 'PEN'): string {
  if (cents === null) return '—';
  return new Intl.NumberFormat('es-PE', { style: 'currency', currency }).format(cents / 100);
}

/** Modos de supervisión (§36) con su explicación para la interfaz. */
export const MODE_INFO: Record<SupervisionMode, { label: string; text: string }> = {
  conversation: { label: 'Conversación', text: 'Solo conversa y responde; no modifica archivos.' },
  learning: { label: 'Aprendizaje', text: 'Avanza paso a paso explicando cada cambio a nivel principiante.' },
  supervised: { label: 'Supervisado', text: 'Pide tu aprobación antes de cada etapa que modifique archivos. Recomendado.' },
  autonomous: { label: 'Autónomo', text: 'Trabaja dentro de los objetivos, permisos y presupuesto que fijes; se detiene ante decisiones o riesgos.' },
  audit: { label: 'Auditoría', text: 'Solo lectura: revisa, detecta problemas y propone cambios sin aplicarlos.' },
};
