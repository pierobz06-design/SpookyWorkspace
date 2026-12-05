# Sistema de diseño

Fuente visual: `referencia-interfaz.webp` y §26–30. Estética inspirada en macOS/iOS (revisión pedida por el usuario el 2026-12-04), respetando las restricciones del §26.

## Principios
- Grises del sistema y un solo color de acento (azul). El color solo comunica estado: verde (en curso o correcto), naranja (espera o revisión) y rojo (fallo o acción peligrosa).
- Superficies agrupadas: listas en tarjetas redondeadas (10 px) con separadores finos sangrados, como en Ajustes de iOS y macOS.
- Barras translúcidas (`backdrop-filter`) en el menú y la barra superior. Sin degradados, brillos ni halos.
- Títulos grandes y en negrita (28 px, Segoe UI Variable Display), con interletrado ajustado.
- Movimiento breve (120–220 ms, curva estándar de Apple). Se desactiva con "reducir movimiento".
- Sin botones falsos: lo que no existe se explica en texto. Estados vacíos con icono suave, título y explicación (al estilo de ContentUnavailableView).
- Ventana nativa de Windows (Edge en modo app): no se dibujan controles de ventana ni los círculos de macOS.

## Tokens (`app/web/src/styles/tokens.css`)
| Token | Uso |
|---|---|
| `--bg`, `--surface`, `--surface-2` | Fondo (#f5f5f7 / #1c1c1e), tarjetas y zonas secundarias |
| `--bg-chrome`, `--chrome-glass` | Menú y barra superior (sólido para medir contraste, translúcido para mostrar) |
| `--fill`, `--fill-strong`, `--hover`, `--active` | Botones grises, controles e interacción |
| `--separator`, `--border`, `--border-strong` | Separadores finos y bordes de campos |
| `--text`, `--text-muted` | Texto principal y secundario |
| `--accent` / `--accent-fill` / `--accent-text` / `--accent-soft` | Enlaces / botón principal y burbuja propia / su texto / selección suave |
| `--success`, `--warning`, `--danger` | Estados |
| `--shadow-sm`, `--shadow-lg` | Tarjetas / hojas y paneles |
| `--console-bg`, `--console-text` | Salida de comandos (siempre oscura) |

`--accent` (texto) y `--accent-fill` (fondos) están separados para que ambos cumplan el contraste WCAG en claro y en oscuro. `tests/designTokens.test.ts` lo verifica: texto ≥ 7:1, texto secundario y acento ≥ 4,5:1, estados ≥ 3:1, consola ≥ 7:1. Además exige que el bloque oscuro de "Sistema" sea idéntico al del tema oscuro.

## Temas
Claro · Oscuro · Mixto (`.chrome` con los tokens oscuros) · Sistema (predeterminado; sigue a Windows en vivo). El tema se guarda en el servidor y en `localStorage`; `public/theme-init.js` lo aplica antes de pintar.

## Componentes (`app/web/src/styles/app.css`, `components/ui.tsx`)
- Estructura: `topbar` (marca, botón Buscar con atajo Ctrl K, notificaciones, configuración) · `sidebar` (212 px, contraído 60 px) · `content` (máx. 980 px; 1280 px en el espacio de proyecto).
- Listas: `group` + `row` (`row-icon`, `row-main`, `row-title`, `row-subtitle`, `row-meta`, `row-actions`, `chevron`), `row-link` (filas pulsables) y `row-empty`.
- Controles: `btn` (gris), `btn-primary`, `btn-danger`, `btn-sm` (píldora), `btn-plain`, `icon-btn`, `switch` (interruptor iOS), `segmented` (temas y pestañas), `input`, `textarea`, `select`, `field`.
- Mensajes: `notice` (con franja de color según el tono), `tag`, `badge`, `status-dot`, `empty-state`.
- Capas: `sheet` (hoja modal con `<dialog>`, fondo desenfocado), `search-dialog` (al estilo Spotlight), `popover` (notificaciones).
- Proyecto: `chat` (lista de conversaciones + burbujas `msg-user` / `msg-assistant` + `composer`), `files` (árbol + visor `code` con números de línea y `diff-add` / `diff-del`), `console`.
- Pantallas estrechas (≤ 760 px): el menú pasa a panel deslizable. A 860 px o menos, el chat y los archivos se apilan en una columna.

## Accesibilidad
Enlace "Saltar al contenido", `aria-current` en el menú, foco al título al cambiar de página, anillo de foco visible de 3 px, etiquetas en todos los controles con icono, diálogos y paneles nativos (Escape cierra), `role="switch"` en los interruptores, `aria-live` en la consola y contraste verificado.
