import { Component, lazy, type ComponentType, type ReactNode } from 'react';

const RELOAD_FLAG = 'sw.chunkReload';

/**
 * Carga bajo demanda resistente a actualizaciones: si la interfaz se recompiló mientras la ventana
 * estaba abierta, los archivos de las secciones cambian de nombre y la carga falla. En ese caso se
 * recarga la ventana una sola vez para tomar la versión nueva (sin bucles de recarga).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mismo tipo que exige React.lazy
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const mod = await load();
      sessionStorage.removeItem(RELOAD_FLAG);
      return mod;
    } catch (error) {
      if (!sessionStorage.getItem(RELOAD_FLAG)) {
        sessionStorage.setItem(RELOAD_FLAG, '1');
        window.location.reload();
        return new Promise<never>(() => undefined);
      }
      throw error;
    }
  });
}

/**
 * Si una sección falla al mostrarse, se ve un mensaje con «Recargar» en lugar de una pantalla vacía;
 * el resto de la aplicación (menú, barra superior) sigue funcionando.
 */
export class PageErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <section aria-label="Error al mostrar la sección">
        <h1 className="page-title" tabIndex={-1}>
          No se pudo mostrar esta sección
        </h1>
        <div className="notice" data-tone="danger" role="alert">
          Ocurrió un error al abrirla. Tus datos no se perdieron. Recarga la ventana; si vuelve a pasar, cierra SpookyWorkspace desde Configuración y ábrelo de nuevo.
          <div className="small muted" style={{ marginTop: 6 }}>
            Detalle: {this.state.error.message}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            sessionStorage.removeItem(RELOAD_FLAG);
            window.location.reload();
          }}
        >
          Recargar
        </button>
      </section>
    );
  }
}
