import { useEffect, useRef } from 'react';
import type { AttentionItem } from '../lib/api';
import { navigate, onLinkClick } from '../lib/router';
import { IconBell, IconMenu, IconSearch, IconSettings } from './icons';
import { SearchDialog } from './SearchDialog';

interface Props {
  navOpen: boolean;
  onToggleNav: () => void;
  attention: AttentionItem[];
}

function Logo() {
  return (
    <svg width="16" height="16" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 6c-4.4 0-8 3.6-8 8v11l2.7-2 2.6 2 2.7-2 2.7 2 2.6-2 2.7 2V14c0-4.4-3.6-8-8-8z" fill="currentColor" />
      <circle cx="13" cy="14" r="1.7" fill="var(--text)" />
      <circle cx="19" cy="14" r="1.7" fill="var(--text)" />
    </svg>
  );
}

export function Topbar({ navOpen, onToggleNav, attention }: Props) {
  const searchRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!searchRef.current?.open) searchRef.current?.showModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const count = attention.length;

  return (
    <header className="topbar chrome">
      <button
        type="button"
        className="icon-btn menu-btn"
        aria-label={navOpen ? 'Cerrar menú' : 'Abrir menú'}
        aria-expanded={navOpen}
        aria-controls="sidebar"
        onClick={onToggleNav}
      >
        <IconMenu size={18} />
      </button>
      <div className="brand">
        <span className="brand-mark">
          <Logo />
        </span>
        <span>SpookyWorkspace</span>
      </div>
      <div className="topbar-actions">
        <button type="button" className="search-trigger" aria-label="Buscar (Ctrl+K)" onClick={() => searchRef.current?.showModal()}>
          <IconSearch size={15} />
          <span>Buscar</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button
          type="button"
          className="icon-btn"
          popoverTarget="notifications"
          aria-label={count ? `Notificaciones: ${count} pendientes` : 'Notificaciones'}
          title="Notificaciones"
        >
          <IconBell size={17} />
          {count > 0 && (
            <span className="badge" aria-hidden="true">
              {count > 9 ? '9+' : count}
            </span>
          )}
        </button>
        <button type="button" className="icon-btn" aria-label="Configuración" title="Configuración" onClick={() => navigate('/configuracion')}>
          <IconSettings size={17} />
        </button>
      </div>

      <div id="notifications" popover="auto" className="popover" role="dialog" aria-label="Notificaciones">
        <p className="popover-title">Notificaciones</p>
        {count === 0 ? (
          <p className="row-empty">No hay nada pendiente.</p>
        ) : (
          <ul className="group">
            {attention.map((a) => (
              <li key={a.id}>
                <div className="row">
                  <div className="row-main">
                    <div className="row-title">{a.title}</div>
                    {a.detail && <div className="row-subtitle">{a.detail}</div>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {count > 0 && (
          <p className="small popover-footer">
            <a
              href="/"
              onClick={(e) => {
                document.getElementById('notifications')?.hidePopover();
                onLinkClick(e, '/');
              }}
            >
              Ver en Inicio
            </a>
          </p>
        )}
      </div>

      <SearchDialog ref={searchRef} />
    </header>
  );
}
