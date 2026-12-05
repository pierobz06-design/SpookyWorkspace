import { IconClock } from '../components/icons';
import { EmptyState, PageHeader } from '../components/ui';
import type { NavItem } from '../nav';

/**
 * Módulo aún no construido (§29: durante el desarrollo se identifican los pendientes).
 * No muestra botones ni datos simulados. En la versión final estos módulos se ocultan.
 */
export default function Pending({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <>
      <PageHeader title={item.label} subtitle={<span className="tag">En desarrollo · Fase {item.availableInPhase}</span>} />
      <div className="group">
        <EmptyState
          icon={<Icon size={22} />}
          title={`${item.label} llega en la Fase ${item.availableInPhase}`}
          text={
            <>
              {item.description}
              <br />
              Mientras tanto no hay funciones disponibles aquí.
            </>
          }
        />
      </div>
    </>
  );
}

export function NotFound() {
  return (
    <>
      <PageHeader title="Página no encontrada" />
      <div className="group">
        <EmptyState icon={<IconClock size={22} />} title="Esta dirección no existe" text="Usa el menú lateral para continuar." />
      </div>
    </>
  );
}
