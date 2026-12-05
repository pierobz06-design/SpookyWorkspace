import { useEffect, useRef } from 'react';
import type { AttentionItem } from '../lib/api';
import { navigate, onLinkClick } from '../lib/router';
import { IconBell, IconLogo, IconMenu, IconSearch, IconSettings } from './icons';
import { SearchDialog } from './SearchDialog';

interface Props {
  navOpen: boolean;
  onToggleNav: () => void;
  attention: AttentionItem[];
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
        <IconLogo size={18} />
        <span>SpookyWorkspace</span>
      </div>
      <div className="topbar-actions">
        <button type="button" className="icon-btn" aria-label="Buscar (Ctrl+K)" title="Buscar (Ctrl+K)" onClick={() => searchRef.current?.showModal()}>
          <IconSearch />
        </button>
        <button
          type="button"
          className="icon-btn"
          popoverTarget="notifications"
          aria-label={count ? `Notificaciones: ${count} pendientes` : 'Notificaciones'}
          title="Notificaciones"
        >
          <IconBell />
          {count > 0 && (
            <span className="badge" aria-hidden="true">
              {count > 9 ? '9+' : count}
            </span>
          )}
        </button>
        <button type="button" className="icon-btn" aria-label="Configuración" title="Configuración" onClick={() => navigate('/configuracion')}>
          <IconSettings />
        </button>
      </div>

      <div id="notifications" popover="auto" className="popover" role="dialog" aria-label="Notificaciones">
        <p className="popover-title">Notificaciones</p>
        {count === 0 ? (
          <p className="empty">No hay nada pendiente.</p>
        ) : (
          <ul className="list-box">
            {attention.map((a) => (
              <li key={a.id}>
                <div className="item-main">
                  <div className="item-title">{a.title}</div>
                  {a.detail && <div className="item-detail">{a.detail}</div>}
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
