import fs from 'node:fs';
import path from 'node:path';
import { isWithin } from '../core/security/pathGuard.ts';

/**
 * Servidor mínimo de archivos de la interfaz compilada (dist/web), sin dependencias.
 * Solo entrega archivos regulares dentro de la carpeta; nunca lista directorios.
 */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

export interface StaticFile {
  body: Buffer;
  type: string;
  /** Los archivos de /assets llevan hash en el nombre: se pueden guardar en caché para siempre. */
  immutable: boolean;
  mtimeMs: number;
  size: number;
}

export class StaticFiles {
  readonly #root: string;
  readonly #cache = new Map<string, StaticFile>();
  readonly #useCache: boolean;

  constructor(root: string, options: { cache?: boolean } = {}) {
    this.#root = path.resolve(root);
    this.#useCache = options.cache ?? true;
  }

  get available(): boolean {
    return fs.existsSync(path.join(this.#root, 'index.html'));
  }

  /** Devuelve el archivo para una ruta URL ya decodificada, o null. */
  get(urlPath: string): StaticFile | null {
    if (urlPath.includes('\0') || urlPath.includes('\\')) return null;
    const relative = urlPath.replace(/^\/+/, '');
    if (!relative) return null;
    const file = path.resolve(this.#root, relative);
    if (!isWithin(this.#root, file) || file === this.#root) return null;
    const type = TYPES[path.extname(file).toLowerCase()];
    if (!type) return null;

    try {
      // La caché se valida con fecha y tamaño en cada petición: si la interfaz se recompila con la
      // aplicación abierta, se entrega la versión nueva (antes, index.html viejo → páginas en negro).
      const st = fs.lstatSync(file);
      if (!st.isFile()) {
        this.#cache.delete(file);
        return null;
      }
      const cached = this.#useCache ? this.#cache.get(file) : undefined;
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached;
      const entry: StaticFile = { body: fs.readFileSync(file), type, immutable: relative.startsWith('assets/'), mtimeMs: st.mtimeMs, size: st.size };
      if (this.#useCache) this.#cache.set(file, entry);
      return entry;
    } catch {
      this.#cache.delete(file);
      return null;
    }
  }

  index(): StaticFile | null {
    return this.get('/index.html');
  }
}
