import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Auditoría automática de las webs que se generan para clientes, sin IA. Comprueba lo que se puede
 * comprobar leyendo los archivos: cabeceras, claves, formularios, panel, imágenes y dependencias.
 * No sustituye la revisión final ni una prueba con la web publicada.
 */

export interface WebAudit {
  ok: boolean;
  errors: string[];
  warnings: string[];
  checkedAt: string;
}

export type NpmAudit = (dir: string, signal: AbortSignal) => Promise<{ high: number; other: number } | null>;

const TEXT = /\.(html?|css|m?js|cjs|ts|tsx|jsx|json|svg|txt|md|toml|ya?ml)$/i;
const TURNSTILE = 'https://challenges.cloudflare.com';
const KEY_FORMATS = /\b(sk-[A-Za-z0-9_-]{20,}|AIza[\w-]{30,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,})|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const KEY_LITERAL = /\b\w*(?:secret|password|passwd|contrase[nñ]\w*|api_?key|clave|token)\w*["']?\s*[:=]\s*["'`][\w\-/+=.]{12,}["'`]/i;
const ADMIN = /(^|\/)(admin|administrador|panel|dashboard|login|acceso|intranet)(\.|\/|$)/i;

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=[\\s/>])`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const tags = (html: string, name: string): string[] => [...html.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^>"'])*>`, 'gi'))].map((m) => m[0]);

/** Todos los archivos de la demo, también los minificados. No sigue enlaces. */
function listFiles(root: string): { rel: string; full: string; size: number }[] {
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => !['node_modules', '.git', '.wrangler'].includes(e.name))
    .flatMap((e) => {
      const full = path.join(root, e.name);
      if (e.isDirectory()) return listFiles(full).map((f) => ({ ...f, rel: `${e.name}/${f.rel}` }));
      return e.isFile() ? [{ rel: e.name, full, size: fs.statSync(full).size }] : [];
    });
}
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** Cabeceras de la sección «/*» del archivo _headers de Cloudflare Pages. */
function globalHeaders(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let global = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      global = line.trim() === '/*';
      continue;
    }
    const at = line.indexOf(':');
    if (global && at > 0) out.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  return out;
}

function checkHeaders(site: string, usesInlineStyle: boolean, errors: string[]): void {
  const file = path.join(site, '_headers');
  if (!fs.existsSync(file)) {
    errors.push('Falta sitio/_headers con las cabeceras de seguridad.');
    return;
  }
  const h = globalHeaders(fs.readFileSync(file, 'utf8'));
  const csp = h.get('content-security-policy') ?? '';
  const directives = new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map((d) => [d[0]!.toLowerCase(), d.slice(1)]));
  const script = directives.get('script-src') ?? directives.get('default-src');
  const style = directives.get('style-src') ?? directives.get('default-src');
  if (!csp) errors.push('_headers: falta Content-Security-Policy en la sección /*.');
  else if (!script || script.some((v) => ["'unsafe-inline'", "'unsafe-eval'", '*', 'https:', 'http:', 'data:'].includes(v))) errors.push('_headers: la política de contenido permite scripts de cualquier origen o en línea.');
  if (csp && usesInlineStyle && !style?.includes("'unsafe-inline'")) errors.push('Hay estilos en línea que la política de contenido bloqueará: pásalos a un archivo CSS.');
  if (!/max-age=\d{6,}/.test(h.get('strict-transport-security') ?? '')) errors.push('_headers: falta Strict-Transport-Security (HTTPS obligatorio).');
  if ((h.get('x-content-type-options') ?? '').toLowerCase() !== 'nosniff') errors.push('_headers: falta X-Content-Type-Options: nosniff.');
  if (!h.get('referrer-policy')) errors.push('_headers: falta Referrer-Policy.');
  if (!directives.has('frame-ancestors') && !h.get('x-frame-options')) errors.push('_headers: falta impedir que otra web la incruste (frame-ancestors o X-Frame-Options).');
}

function checkForm(form: string, rel: string, errors: string[]): void {
  const open = tags(form, 'form')[0] ?? '';
  const where = `${rel}: el formulario`;
  if ((attr(open, 'method') ?? '').toLowerCase() !== 'post') errors.push(`${where} debe enviarse con method="post".`);
  const inputs = [...tags(form, 'input'), ...tags(form, 'textarea')];
  const free = inputs.filter((t) => !/^(hidden|checkbox|radio|submit|button|date|time|number|range|file)$/i.test(attr(t, 'type') ?? 'text'));
  if (!inputs.some((t) => attr(t, 'required') !== null)) errors.push(`${where} no tiene campos obligatorios (required).`);
  if (free.some((t) => attr(t, 'maxlength') === null)) errors.push(`${where} tiene campos de texto sin límite (maxlength).`);
  if (!inputs.some((t) => attr(t, 'name') === 'trampa')) errors.push(`${where} no tiene el campo trampa contra spam (name="trampa").`);
  if (!/class\s*=\s*["'][^"']*\bcf-turnstile\b/i.test(form)) errors.push(`${where} no tiene el control anti spam de Turnstile (class="cf-turnstile").`);
  if (!/href\s*=\s*["'][^"']*privacidad/i.test(form)) errors.push(`${where} no enlaza el aviso de privacidad.`);
}

/** Vulnerabilidades conocidas de las dependencias, en una carpeta aparte para no usar la configuración del proyecto. */
const npmAudit: NpmAudit = async (dir, signal) => {
  const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!fs.existsSync(cli)) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spooky-audit-'));
  try {
    for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(dir, f), path.join(tmp, f));
    const out = await new Promise<string>((resolve) => {
      // npm termina con error cuando encuentra fallos: lo que importa es su salida.
      execFile(process.execPath, [cli, 'audit', '--json', '--package-lock-only', '--ignore-scripts', '--registry=https://registry.npmjs.org/'], { cwd: tmp, timeout: 60_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8', signal }, (_e, stdout) => resolve(stdout));
    });
    const v = (JSON.parse(out) as { metadata?: { vulnerabilities?: Record<string, number> } }).metadata?.vulnerabilities;
    return v ? { high: (v['high'] ?? 0) + (v['critical'] ?? 0), other: (v['moderate'] ?? 0) + (v['low'] ?? 0) } : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
};

export async function auditWeb(root: string, options: { signal?: AbortSignal; npm?: NpmAudit } = {}): Promise<WebAudit> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const site = path.join(root, 'sitio');
  const files = listFiles(root);
  const read = (full: string) => fs.readFileSync(full, 'utf8');
  const html = files.filter((f) => f.rel.startsWith('sitio/') && /\.html?$/i.test(f.rel)).map((f) => ({ rel: f.rel, full: f.full, text: read(f.full).replace(/<!--[\s\S]*?-->/g, '') }));
  const server = files.filter((f) => /^functions\/.+\.(m?js|ts)$/i.test(f.rel)).map((f) => read(f.full)).join('\n');

  if (!fs.existsSync(path.join(site, 'index.html'))) errors.push('Falta sitio/index.html.');

  // ---------- Claves ----------
  const envFiles = fs.readdirSync(root).filter((n) => /^(\.env(\..+)?|\.dev\.vars)$/i.test(n) && !/example|ejemplo/i.test(n));
  for (const n of envFiles) errors.push(`${n}: las claves no se guardan en la carpeta de la web. Van en la configuración del alojamiento.`);
  for (const f of files) {
    if (!TEXT.test(f.rel) || /package-lock\.json$/.test(f.rel)) continue;
    if (f.size > MAX_TEXT_BYTES) {
      errors.push(`${f.rel}: es demasiado grande para revisarlo (más de 2 MB).`);
      continue;
    }
    const text = read(f.full);
    if (KEY_FORMATS.test(text) || KEY_LITERAL.test(text)) errors.push(`${f.rel}: parece contener una clave o contraseña escrita en el código.`);
    if (/\.(m?js|ts)$/i.test(f.rel) && /\beval\s*\(|new Function\s*\(|document\.write\s*\(/.test(text)) errors.push(`${f.rel}: usa eval, new Function o document.write.`);
    if (/^sitio\/.*\.js$/i.test(f.rel) && /\.(inner|outer)HTML\s*=|insertAdjacentHTML/.test(text)) warnings.push(`${f.rel}: escribe HTML desde JavaScript; confirma que nunca usa datos de visitantes.`);
    if (f.rel.startsWith('sitio/') && /\.(css|js)$/i.test(f.rel) && /(url\(|@import|fetch\()\s*["']?http:\/\//i.test(text)) errors.push(`${f.rel}: carga recursos sin HTTPS.`);
    if (/\.css$/i.test(f.rel) && /(@import\s+(url\()?|url\()\s*["']?https:\/\//i.test(text)) errors.push(`${f.rel}: carga recursos de otra web; guárdalos en sitio/.`);
  }

  // ---------- Páginas ----------
  let inlineStyle = false;
  for (const { rel, full, text } of html) {
    const all = [...text.matchAll(/<[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>/gi)].map((m) => m[0]);
    const markup = text.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
    if (/<style\b/i.test(text) || all.some((t) => attr(t, 'style') !== null)) inlineStyle = true;
    if (all.some((t) => /\son[a-z]+\s*=/i.test(t.replace(/"[^"]*"|'[^']*'/g, '""')))) errors.push(`${rel}: tiene acciones en línea (onclick y similares); pásalas a un archivo JavaScript.`);
    for (const t of tags(text, 'script')) {
      const src = attr(t, 'src');
      if (src === null) {
        if (!/ld\+json/i.test(attr(t, 'type') ?? '')) errors.push(`${rel}: tiene un script en línea; pásalo a un archivo.`);
      } else if (/^(https?:)?\/\//i.test(src) && !src.startsWith(`${TURNSTILE}/`)) errors.push(`${rel}: carga un script externo (${src.slice(0, 120)}).`);
    }
    for (const t of tags(text, 'link')) if (/stylesheet|icon|preload/i.test(attr(t, 'rel') ?? '') && /^(https?:)?\/\//i.test(attr(t, 'href') ?? '')) errors.push(`${rel}: carga estilos o fuentes de otra web; guárdalos en sitio/.`);
    if (all.some((t) => ['src', 'href', 'action', 'poster'].some((a) => /^\s*(http:\/\/|javascript:)/i.test(attr(t, a) ?? '')))) errors.push(`${rel}: tiene enlaces o recursos sin HTTPS.`);
    for (const t of tags(text, 'img')) {
      const src = attr(t, 'src') ?? '';
      if (attr(t, 'alt') === null) errors.push(`${rel}: la imagen ${src.slice(0, 80)} no tiene texto alternativo.`);
      if (/^(https?:)?\/\//i.test(src)) errors.push(`${rel}: la imagen ${src.slice(0, 80)} se carga de otra web; guárdala en sitio/imagenes/.`);
      else if (src && !src.startsWith('data:')) {
        let clean = src.split(/[?#]/)[0]!;
        try {
          clean = decodeURIComponent(clean);
        } catch {
          /* se busca tal como está escrita */
        }
        const target = clean.startsWith('/') ? path.join(site, clean) : path.join(path.dirname(full), clean);
        if (!fs.existsSync(target)) errors.push(`${rel}: no existe la imagen ${src.slice(0, 80)}.`);
      }
    }
    const metas = tags(text, 'meta');
    if (!metas.some((t) => /^viewport$/i.test(attr(t, 'name') ?? '') && /width=device-width/i.test(attr(t, 'content') ?? ''))) errors.push(`${rel}: falta la etiqueta viewport para celulares.`);
    if (!metas.some((t) => /^robots$/i.test(attr(t, 'name') ?? '') && /noindex/i.test(attr(t, 'content') ?? ''))) errors.push(`${rel}: es una demo y debe llevar la etiqueta robots con noindex.`);
    if (!/<html[^>]*\slang=/i.test(text) || !/<title>[^<]+<\/title>/i.test(text)) errors.push(`${rel}: falta el idioma o el título de la página.`);
    if (/lorem ipsum/i.test(markup)) errors.push(`${rel}: quedó texto «lorem ipsum».`);
    if (/\p{Extended_Pictographic}/u.test(markup.replace(/[©®™]/g, ''))) errors.push(`${rel}: usa emojis como iconos; cámbialos por SVG o quítalos.`);
  }
  checkHeaders(site, inlineStyle, errors);

  // ---------- Formularios ----------
  const forms = html.flatMap((p) => [...p.text.matchAll(/<form\b[\s\S]*?<\/form>/gi)].map((m) => ({ rel: p.rel, form: m[0] })));
  for (const f of forms) checkForm(f.form, f.rel, errors);
  if (forms.length) {
    if (!server) errors.push('Hay formularios, pero falta la función del servidor en functions/ que los valide.');
    else {
      if (!server.includes(`${TURNSTILE}/turnstile/v0/siteverify`)) errors.push('functions/: no verifica el control anti spam con Turnstile (siteverify).');
      if (!/\btrampa\b/.test(server)) errors.push('functions/: no comprueba el campo trampa.');
      if (!/\.length\b|\.max\(/.test(server)) errors.push('functions/: no limita la longitud de los datos recibidos.');
    }
  }

  // ---------- Panel de administración ----------
  const links = html.flatMap((p) => tags(p.text, 'a').map((t) => (attr(t, 'href') ?? '').split(/[?#]/)[0]!)).filter((h) => !/^[a-z]+:/i.test(h));
  const admin = [...files.map((f) => f.rel).filter((r) => /^(sitio|functions)\//.test(r)), ...links].find((r) => ADMIN.test(r));
  if (admin || html.some((p) => /type\s*=\s*["']?password/i.test(p.text))) {
    const access = /Cf-Access-Jwt-Assertion/i.test(server) && /\/cdn-cgi\/access\/certs/.test(server);
    const own = /\b(scrypt|argon2|bcrypt|PBKDF2)/i.test(server) && /\b(intentos|attempts|rate_?limit)/i.test(server) && /\b(totp|2fa|segundo factor|segundo_factor)/i.test(server);
    if (!access && !own) errors.push(`Hay una zona de administración (${admin ?? 'campo de contraseña'}) sin protección completa: usa Cloudflare Access verificando su firma, o acceso propio con hash, límite de intentos y segundo factor. Si no hace falta, quítala.`);
    else warnings.push('Hay una zona de administración: prueba su acceso con la web publicada antes de entregarla.');
  }

  // ---------- Dependencias ----------
  const manifests = files.filter((f) => /(^|\/)package\.json$/.test(f.rel));
  for (const m of manifests) {
    let deps = 0;
    try {
      const p = JSON.parse(read(m.full)) as Record<string, Record<string, string> | undefined>;
      deps = Object.keys({ ...p['dependencies'], ...p['devDependencies'] }).length;
    } catch {
      errors.push(`${m.rel}: no se puede leer.`);
      continue;
    }
    if (!deps) continue;
    const dir = path.dirname(m.full);
    if (!fs.existsSync(path.join(dir, 'package-lock.json'))) {
      errors.push(`${m.rel}: tiene dependencias sin package-lock.json, así que no se pueden auditar. Quítalas si no son imprescindibles.`);
      continue;
    }
    const r = await (options.npm ?? npmAudit)(dir, options.signal ?? new AbortController().signal);
    if (!r) warnings.push(`${m.rel}: no se pudieron auditar las dependencias (¿sin conexión?). Repite la auditoría antes de entregar.`);
    else if (r.high) errors.push(`${m.rel}: ${r.high} dependencias con fallos de seguridad graves.`);
    else if (r.other) warnings.push(`${m.rel}: ${r.other} dependencias con fallos de seguridad menores.`);
  }

  return { ok: errors.length === 0, errors: [...new Set(errors)], warnings: [...new Set(warnings)], checkedAt: new Date().toISOString() };
}

export function auditText(a: WebAudit): string {
  return [
    a.ok ? 'Auditoría web sin errores.' : `Auditoría web con ${a.errors.length} errores:`,
    ...a.errors.slice(0, 40).map((e) => `- ${e}`),
    ...(a.warnings.length ? ['Avisos:', ...a.warnings.slice(0, 20).map((w) => `- ${w}`)] : []),
  ].join('\n');
}
