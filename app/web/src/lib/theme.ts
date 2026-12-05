import type { Theme } from './api';

/**
 * Aplica el tema al documento al instante (sin recargar) y lo recuerda en localStorage
 * para que theme-init.js lo use en el siguiente arranque. El tema "system" lo resuelve el CSS
 * con prefers-color-scheme, así sigue los cambios de Windows en vivo.
 */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme;
  try {
    localStorage.setItem('sw.theme', theme);
  } catch {
    /* sin almacenamiento local: solo se pierde la caché */
  }
}

export function applySidebarCollapsed(collapsed: boolean): void {
  if (collapsed) document.documentElement.dataset['sidebar'] = 'collapsed';
  else delete document.documentElement.dataset['sidebar'];
  try {
    localStorage.setItem('sw.sidebarCollapsed', String(collapsed));
  } catch {
    /* idem */
  }
}

export const THEME_OPTIONS: { value: Theme; label: string }[] = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Oscuro' },
  { value: 'mixed', label: 'Mixto' },
  { value: 'system', label: 'Sistema' },
];
