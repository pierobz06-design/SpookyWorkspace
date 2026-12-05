# Sistema de diseño

Fuente visual: `referencia-interfaz.webp` y §26–30. Objetivo: interfaz sobria, neutra, legible y rápida.

## Principios
- Colores neutros; el color solo comunica estado (verde en curso, naranja en espera, rojo problema o acción peligrosa).
- Sin degradados, brillos, sombras decorativas, tarjetas gigantes, gráficos decorativos, porcentajes inventados ni animaciones pesadas (solo transiciones de 120 ms, desactivadas con "reducir movimiento").
- Sin botones falsos: si una función no existe aún, se explica en texto y no se muestra control.
- Estados vacíos útiles: dicen qué aparecerá ahí. Nunca datos de ejemplo.
- Divulgación progresiva: los detalles técnicos se muestran solo donde hacen falta (p. ej. Configuración → Acerca de).
- Ventana nativa de Windows (Edge en modo aplicación): no se dibujan controles de ventana ni "círculos de macOS".

## Tokens (`app/web/src/styles/tokens.css`)
| Token | Uso |
|---|---|
| `--bg`, `--bg-chrome`, `--surface` | Fondo del contenido, del menú/barra superior y de cajas |
| `--border`, `--border-strong` | Separadores discretos y bordes de controles |
| `--text`, `--text-muted` | Texto principal y secundario |
| `--accent`, `--accent-text`, `--focus` | Enlaces, botón principal y anillo de foco |
| `--success`, `--warning`, `--danger` | Estados |
| `--hover`, `--active` | Fondos de interacción |
| `--space-1…6`, `--radius-*`, `--text-*` | Espaciado (4 px base), radios y tamaños de letra |

Tipografía: Segoe UI Variable (la de Windows 11), 14 px base.

## Temas
| Tema | Implementación |
|---|---|
| Claro | Tokens base |
| Oscuro | Bloque `@dark-start … @dark-end` |
| Mixto | Contenido claro; `.chrome` (menú y barra superior) con los tokens oscuros |
| Sistema (por defecto) | `prefers-color-scheme`: sigue a Windows en vivo, sin recargar |

El bloque oscuro está repetido dentro de `@media` (CSS no permite reutilizarlo). La prueba `tests/designTokens.test.ts` exige que ambos sean idénticos y comprueba el contraste WCAG: texto ≥ 7:1, texto secundario y acento ≥ 4.5:1, estados ≥ 3:1.

El tema elegido se guarda en el servidor (fuente de verdad) y en `localStorage`, que `public/theme-init.js` lee antes de pintar para evitar parpadeos (la CSP no permite scripts en línea).

## Estructura
- Barra superior (48 px): marca, búsqueda (Ctrl+K), notificaciones y configuración.
- Menú lateral (184 px, contraído 52 px; se recuerda): 9 módulos + Configuración abajo, separado.
- Contenido: máx. 920 px, título 20 px, secciones 16 px.
- ≤ 760 px: el menú pasa a panel deslizable con fondo atenuado; las acciones de las listas bajan bajo el texto.

## Componentes (`app/web/src/styles/app.css`)
`list-box` (lista enmarcada con separadores, como "Requiere tu atención"), `plain-list` + `status-dot` ("Trabajo en curso"), `text-list` ("Resultados recientes"), `btn` (`-primary`, `-danger`, `-sm`), `icon-btn`, `badge`, `segmented` (selector de tema), `setting-row`, `notice`, `tag`, `kv`, `table`, `dialog`, `popover`. Iconos propios en `components/icons.tsx` (trazo 1.6, 16 px).

## Accesibilidad
Enlace "Saltar al contenido", `aria-current` en el menú, foco al título al cambiar de página, foco visible, etiquetas en todos los controles con iconos, diálogos y paneles nativos (`<dialog>`, `popover`) que se cierran con Escape, contraste verificado.
