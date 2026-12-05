import type { ComponentType, SVGProps } from 'react';
import {
  IconAgent,
  IconBriefcase,
  IconCalendar,
  IconDatabase,
  IconFolder,
  IconHome,
  IconMail,
  IconSettings,
  IconUsers,
  IconWallet,
} from './components/icons';

/**
 * Navegación principal (§29). `availableInPhase` indica cuándo se construye cada módulo.
 * Mientras esté pendiente, su página lo explica sin botones falsos; en la versión final
 * los módulos no disponibles se ocultarán.
 */
export interface NavItem {
  path: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement> & { size?: number }>;
  availableInPhase: number | null;
  description: string;
}

export const NAV_MAIN: NavItem[] = [
  { path: '/', label: 'Inicio', icon: IconHome, availableInPhase: null, description: '' },
  {
    path: '/negocios',
    label: 'Negocios',
    icon: IconBriefcase,
    availableInPhase: null,
    description: 'Negocios independientes con objetivos, presupuesto, estrategia, proyectos y finanzas propias, y un laboratorio de investigación de oportunidades.',
  },
  {
    path: '/clientes',
    label: 'Clientes',
    icon: IconUsers,
    availableInPhase: null,
    description: 'CRM propio: empresas, contactos autorizados, oportunidades, propuestas, cotizaciones, seguimientos y consentimientos.',
  },
  {
    path: '/proyectos',
    label: 'Proyectos',
    icon: IconFolder,
    availableInPhase: null,
    description: 'Crear o importar proyectos reales en carpetas autorizadas, con chat, archivos, tareas, historial y apertura en Visual Studio Code.',
  },
  {
    path: '/mensajes',
    label: 'Mensajes',
    icon: IconMail,
    availableInPhase: null,
    description: 'Conversaciones con clientes por canales oficiales y autorizados, con registro de acuerdos, objeciones y consentimiento.',
  },
  {
    path: '/reuniones',
    label: 'Reuniones',
    icon: IconCalendar,
    availableInPhase: null,
    description: 'Preparación de reuniones: presentación PPTX, guion DOCX, cotización PDF, preguntas difíciles y ensayo.',
  },
  {
    path: '/agentes',
    label: 'Agentes IA',
    icon: IconAgent,
    availableInPhase: null,
    description: 'Conexión con Claude, Codex y Gemini mediante sus herramientas oficiales, estado de cada uno, cuotas conocidas y transferencias.',
  },
  {
    path: '/finanzas',
    label: 'Finanzas',
    icon: IconWallet,
    availableInPhase: null,
    description: 'Ingresos y gastos reales, pagos pendientes, rentabilidad por proyecto, presupuestos y costo de IA, en soles por defecto.',
  },
  {
    path: '/memoria',
    label: 'Memoria',
    icon: IconDatabase,
    availableInPhase: null,
    description: 'Conocimiento validado de proyectos, técnicas y preferencias, con origen, vigencia y opción de editar, exportar o eliminar.',
  },
];

export const NAV_FOOTER: NavItem[] = [
  { path: '/configuracion', label: 'Configuración', icon: IconSettings, availableInPhase: null, description: '' },
];

export const ALL_NAV = [...NAV_MAIN, ...NAV_FOOTER];

export function findNav(path: string): NavItem | undefined {
  return ALL_NAV.find((n) => n.path === path);
}
