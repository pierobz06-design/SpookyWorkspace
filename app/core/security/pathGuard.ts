import fs from 'node:fs';
import path from 'node:path';

/**
 * Guardián de rutas (§53). Toda operación de archivos sobre carpetas del usuario
 * debe pasar por aquí. Bloquea:
 *  - salir de la carpeta con `..` (traversal) o con rutas absolutas ajenas
 *  - trucos de prefijo (C:\Proyectos2 no está dentro de C:\Proyectos)
 *  - enlaces simbólicos y junctions que apuntan fuera
 *  - rutas UNC/de dispositivo (\\servidor, \\?\), flujos alternativos (archivo:flujo),
 *    nombres reservados de Windows (CON, NUL…) y segmentos acabados en punto o espacio
 * Limitación conocida: entre la comprobación y el uso podría cambiar el disco (TOCTOU);
 * por eso las operaciones de escritura deben volver a validar justo antes de actuar.
 */

export type PathDenyReason =
  | 'invalid'
  | 'unc_or_device'
  | 'reserved_name'
  | 'alternate_stream'
  | 'outside_roots'
  | 'link_escape'
  | 'no_roots';

export class PathAccessError extends Error {
  override name = 'PathAccessError';
  readonly reason: PathDenyReason;
  constructor(reason: PathDenyReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

const IS_WINDOWS = process.platform === 'win32';
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** ¿`target` está dentro de `root` (o es la misma)? Compara sin distinguir mayúsculas en Windows. */
export function isWithin(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

/** Validación de forma, sin tocar el disco. */
export function assertSafeSyntax(input: string): void {
  if (typeof input !== 'string' || input.length === 0 || input.length > 32_000 || input.includes('\0')) {
    throw new PathAccessError('invalid', 'Ruta vacía o no válida.');
  }
  if (/^[\\/]{2}/.test(input)) {
    throw new PathAccessError('unc_or_device', 'No se permiten rutas de red ni de dispositivo.');
  }
  if (!IS_WINDOWS) return;
  const resolved = path.resolve(input);
  const withoutDrive = resolved.replace(/^[a-zA-Z]:/, '');
  for (const segment of withoutDrive.split(/[\\/]/).filter(Boolean)) {
    if (segment.includes(':')) throw new PathAccessError('alternate_stream', 'No se permiten flujos alternativos (":").');
    if (RESERVED.test(segment)) throw new PathAccessError('reserved_name', `"${segment}" es un nombre reservado de Windows.`);
    if (/[. ]$/.test(segment)) throw new PathAccessError('invalid', `El nombre "${segment}" no puede terminar en punto o espacio.`);
  }
}

/** Ruta real del ancestro existente más cercano + el resto que aún no existe. */
function realPathAllowingMissing(target: string): string {
  let current = target;
  const missing: string[] = [];
  for (;;) {
    try {
      const real = fs.realpathSync.native(current);
      return missing.length ? path.join(real, ...missing.reverse()) : real;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      const parent = path.dirname(current);
      if (parent === current) return target;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

export class PathGuard {
  readonly #roots: ReadonlyArray<{ lexical: string; real: string }>;

  /** @param roots carpetas autorizadas (deben existir). */
  constructor(roots: readonly string[]) {
    this.#roots = roots.map((r) => {
      const lexical = path.resolve(r);
      return { lexical, real: fs.realpathSync.native(lexical) };
    });
  }

  get roots(): string[] {
    return this.#roots.map((r) => r.lexical);
  }

  /**
   * Devuelve la ruta absoluta si está permitida o lanza PathAccessError.
   * Las rutas relativas se resuelven respecto a `base` (que también debe estar autorizada).
   */
  resolve(input: string, base?: string): string {
    if (this.#roots.length === 0) throw new PathAccessError('no_roots', 'No hay carpetas autorizadas.');
    assertSafeSyntax(input);
    if (base !== undefined) assertSafeSyntax(base);

    let absolute: string;
    if (path.isAbsolute(input)) absolute = path.resolve(input);
    else if (base !== undefined) absolute = path.resolve(base, input);
    else if (this.#roots.length === 1) absolute = path.resolve(this.#roots[0]!.lexical, input);
    else throw new PathAccessError('invalid', 'Ruta relativa ambigua: indica la carpeta base.');

    const root = this.#roots.find((r) => isWithin(r.lexical, absolute));
    if (!root) throw new PathAccessError('outside_roots', 'La ruta está fuera de las carpetas autorizadas.');

    const real = realPathAllowingMissing(absolute);
    if (!isWithin(root.real, real)) {
      throw new PathAccessError('link_escape', 'La ruta usa un enlace o junction que apunta fuera de la carpeta autorizada.');
    }
    return absolute;
  }

  isAllowed(input: string, base?: string): boolean {
    try {
      this.resolve(input, base);
      return true;
    } catch (error) {
      if (error instanceof PathAccessError) return false;
      throw error;
    }
  }
}
