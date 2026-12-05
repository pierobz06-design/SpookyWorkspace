import { useEffect, useRef, type ReactNode } from 'react';
import type { ProjectKind } from '../lib/api';
import { onLinkClick } from '../lib/router';
import { IconChevronLeft, IconCode, IconFile, IconFlask, IconFolder, IconGraduation } from './icons';

/** Componentes compartidos de la interfaz. */

export function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="page-header">
      <div>
        {back && (
          <a className="back-link" href={back.href} onClick={(e) => onLinkClick(e, back.href)}>
            <IconChevronLeft size={14} />
            {back.label}
          </a>
        )}
        <h1 className="page-title" tabIndex={-1}>
          {title}
        </h1>
        {subtitle && <div className="page-subtitle">{subtitle}</div>}
      </div>
      {actions && <div className="toolbar">{actions}</div>}
    </header>
  );
}

export function SectionHeader({ title, id, note, actions }: { title: string; id: string; note?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="section-header">
      <h2 className="section-title" id={id}>
        {title}
      </h2>
      {note && <span className="section-note">{note}</span>}
      {actions}
    </div>
  );
}

export function EmptyState({ icon, title, text, children }: { icon: ReactNode; title: string; text: ReactNode; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">
        {icon}
      </div>
      <p className="empty-title">{title}</p>
      <p className="empty-text">{text}</p>
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}

/** Hoja modal nativa (<dialog>): foco atrapado y Escape para cerrar sin código adicional. */
export function Sheet({
  open,
  onClose,
  onSubmit,
  title,
  children,
  footer,
  label,
}: {
  open: boolean;
  onClose: () => void;
  /** Se llama al pulsar Intro en un campo. */
  onSubmit?: () => void;
  title: string;
  children: ReactNode;
  footer: ReactNode;
  label?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className="sheet" aria-label={label ?? title} onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}
      >
        <div className="sheet-header">
          <h2 className="sheet-title">{title}</h2>
        </div>
        <div className="sheet-body">{children}</div>
        <div className="sheet-footer">{footer}</div>
      </form>
    </dialog>
  );
}

export const KIND_LABELS: Record<ProjectKind, string> = {
  software: 'Desarrollo',
  academic: 'Académico',
  research: 'Investigación',
  document: 'Documentos',
  general: 'General',
};

export function KindIcon({ kind, size = 16 }: { kind: ProjectKind; size?: number }) {
  if (kind === 'software') return <IconCode size={size} />;
  if (kind === 'academic') return <IconGraduation size={size} />;
  if (kind === 'research') return <IconFlask size={size} />;
  if (kind === 'document') return <IconFile size={size} />;
  return <IconFolder size={size} />;
}

export function StatusDot({ state, label }: { state: string; label?: string }) {
  return <span className="status-dot" data-state={state} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}
