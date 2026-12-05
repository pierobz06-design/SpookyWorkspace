import { onLinkClick } from '../lib/router';
import { NAV_FOOTER, NAV_MAIN, type NavItem } from '../nav';
import { IconSidebar } from './icons';

interface Props {
  path: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}

function NavLink({ item, path, collapsed }: { item: NavItem; path: string; collapsed: boolean }) {
  const Icon = item.icon;
  const pending = item.availableInPhase !== null;
  const current = item.path === '/' ? path === '/' : path === item.path || path.startsWith(`${item.path}/`);
  const hint = pending ? `${item.label} (en desarrollo, Fase ${item.availableInPhase})` : item.label;
  return (
    <li>
      <a
        className="nav-link"
        href={item.path}
        aria-current={current ? 'page' : undefined}
        data-pending={pending ? 'true' : undefined}
        title={collapsed ? hint : pending ? hint : undefined}
        onClick={(e) => onLinkClick(e, item.path)}
      >
        <Icon />
        <span className="nav-label">{item.label}</span>
        {collapsed && <span className="visually-hidden">{item.label}</span>}
      </a>
    </li>
  );
}

export function Sidebar({ path, collapsed, onToggleCollapsed }: Props) {
  return (
    <nav className="sidebar chrome" id="sidebar" aria-label="Navegación principal">
      <ul className="nav-list">
        {NAV_MAIN.map((item) => (
          <NavLink key={item.path} item={item} path={path} collapsed={collapsed} />
        ))}
      </ul>
      <ul className="nav-list">
        {NAV_FOOTER.map((item) => (
          <NavLink key={item.path} item={item} path={path} collapsed={collapsed} />
        ))}
      </ul>
      <button
        type="button"
        className="icon-btn collapse-btn"
        onClick={onToggleCollapsed}
        aria-label={collapsed ? 'Expandir menú' : 'Contraer menú'}
        aria-expanded={!collapsed}
        title={collapsed ? 'Expandir menú' : 'Contraer menú'}
      >
        <IconSidebar />
      </button>
    </nav>
  );
}
