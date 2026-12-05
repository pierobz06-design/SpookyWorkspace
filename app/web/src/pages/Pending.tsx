import type { NavItem } from '../nav';

/**
 * Módulo aún no construido (§29: durante el desarrollo se identifican los pendientes).
 * No muestra botones ni datos simulados. En la versión final estos módulos se ocultan.
 */
export default function Pending({ item }: { item: NavItem }) {
  return (
    <>
      <h1 className="page-title" tabIndex={-1}>
        {item.label}
      </h1>
      <p className="page-intro">{item.description}</p>
      <div className="notice" role="status">
        <span className="tag">En desarrollo</span>
        <span>
          Este módulo se construye en la <strong>Fase {item.availableInPhase}</strong>. Mientras tanto no hay funciones disponibles aquí.
        </span>
      </div>
    </>
  );
}

export function NotFound() {
  return (
    <>
      <h1 className="page-title" tabIndex={-1}>
        Página no encontrada
      </h1>
      <p className="muted">La dirección no corresponde a ningún módulo. Usa el menú lateral para continuar.</p>
    </>
  );
}
