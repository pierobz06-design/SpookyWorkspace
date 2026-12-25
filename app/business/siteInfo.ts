import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ProjectError } from '../workspace/projects.ts';
import { emptyBusiness, hiddenPhotos, hidePhotos, imageExt, importFolder, NOTICE, readBusiness, SITE_DIR, writeBusiness, type BusinessImage, type BusinessProduct } from './businessFolder.ts';
import { assertPublicUrl, visitPublic, type Visit, type VisitDeps } from './prospect.ts';

/**
 * Lee la web actual de un negocio para rehacerla en una demo privada: textos, servicios, contacto,
 * horarios, logo e imágenes. Respeta robots.txt, va despacio y nunca entra a redes privadas.
 * Lo leído queda en docs/negocio de la demo, fuera de la carpeta pública sitio/.
 */

const MAX_PAGES = 8;
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MIN_PHOTO_BYTES = 8 * 1024;
const PAUSE_MS = 1000;
const TOTAL_MS = 3 * 60_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; SpookyWorkspace/0.1; lectura puntual de la web de un negocio)';

export interface SiteDeps extends VisitDeps {
  /** Solo pruebas. */
  pause?: (ms: number) => Promise<void>;
}
export interface SitePage {
  url: string;
  title: string;
  description: string;
  lines: string[];
}
export interface SiteInfo {
  url: string;
  checkedAt: string;
  pages: SitePage[];
  phones: string[];
  whatsapp: string[];
  emails: string[];
  social: string[];
  addresses: string[];
  hours: string[];
  services: string[];
  logo: string;
  images: { url: string; alt: string }[];
  notes: string[];
}

// ---------- robots.txt ----------
interface Robots {
  rules: { allow: boolean; path: string }[];
  delayMs: number;
}
export function parseRobots(text: string, agent = 'spookyworkspace'): Robots {
  const groups: { agents: string[]; rules: Robots['rules']; delayMs: number }[] = [];
  let open = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(raw.replace(/#.*/, ''));
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!;
    if (key === 'user-agent') {
      if (!open) groups.push({ agents: [], rules: [], delayMs: 0 });
      groups.at(-1)!.agents.push(value.toLowerCase());
      open = true;
      continue;
    }
    open = false;
    const g = groups.at(-1);
    if (!g) continue;
    if ((key === 'allow' || key === 'disallow') && value) g.rules.push({ allow: key === 'allow', path: value });
    if (key === 'crawl-delay' && Number(value) > 0) g.delayMs = Number(value) * 1000;
  }
  const own = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.includes(a)));
  const use = own.length ? own : groups.filter((g) => g.agents.includes('*'));
  return { rules: use.flatMap((g) => g.rules), delayMs: Math.max(0, ...use.map((g) => g.delayMs)) };
}
export function robotsAllow(robots: Robots, url: URL): boolean {
  const target = url.pathname + url.search;
  let best = { length: -1, allow: true };
  for (const r of robots.rules) {
    const end = r.path.endsWith('$');
    const parts = (end ? r.path.slice(0, -1) : r.path).split('*').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!new RegExp(`^${parts.join('[^]*?')}${end ? '$' : ''}`).test(target)) continue;
    if (r.path.length > best.length || (r.path.length === best.length && r.allow)) best = { length: r.path.length, allow: r.allow };
  }
  return best.allow;
}

// ---------- Lectura del HTML ----------
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', iexcl: '¡', iquest: '¿', copy: '©', ndash: '-', mdash: '-', bull: '-', middot: '-', hellip: '...', laquo: '«', raquo: '»', deg: '°', ordm: 'º', ordf: 'ª' };
function decode(s: string): string {
  return s
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
      const code = dec ? Number(dec) : hex ? Number.parseInt(hex, 16) : 0;
      if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
      return ENTITIES[name as string] ?? all;
    })
    .replace(/[\s\u00a0]+/g, ' ')
    .trim();
}
const attr = (tag: string, name: string): string => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? decode(m[1] ?? m[2] ?? m[3] ?? '') : '';
};
const tags = (html: string, name: string): string[] => [...html.matchAll(new RegExp(`<(?:${name})\\b[^>]*>`, 'gi'))].map((m) => m[0]);
const unique = (list: string[], max: number): string[] => [...new Map(list.filter(Boolean).map((v) => [v.toLowerCase(), v])).values()].slice(0, max);

/** Muchas webs antiguas no usan UTF-8. */
export function decodeBody(body: Buffer, type: string): string {
  const name = /charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString('latin1'))?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(name).decode(body);
  } catch {
    return body.toString('utf8');
  }
}

const HOURS = /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?|domingos?|lun|s[aá]b|dom|todos los d[ií]as|horarios?)\b[^]*\d{1,2}\s*(?::\d{2}|[ap]\.?\s?m\b|h(?:rs?|oras)?\b)/i;
const ADDRESS = /(?:^|\s)(av\.|avenida|jr\.|jir[oó]n|calle|psje\.?|pasaje|mz\.?|urb\.?|carretera|panamericana)\s+\S+.*\d/i;
const SOCIAL = /^https?:\/\/(?:[\w-]+\.)?(facebook|instagram|tiktok|youtube|linkedin)\.com\/(?!sharer|share|plugins|tr\b|intent)[\w@./%?=-]{2,}/i;
const MENU = /^(inicio|home|seguir|tienda|mi cuenta|contacto|cont[aá]ctanos|nosotros|links|categor(ies|[ií]as)|ver (todo|m[aá]s)|horarios?.*|opening hours|blog|eventos|reservas|delivery|buscar|men[uú]|pol[ií]tica.*|t[eé]rminos.*|no se encontr.*|.*no pudo ser encontrad.*)$/i;
const OFFER = /servicio|producto|carta|men[uú]\b|tratamiento|especialidad|soluciones|cat[aá]logo/i;

interface Parsed {
  page: SitePage;
  links: string[];
  phones: string[];
  whatsapp: string[];
  emails: string[];
  social: string[];
  addresses: string[];
  hours: string[];
  services: string[];
  logos: string[];
  images: { url: string; alt: string }[];
}

function jsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || out.length > 200 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    out.push(v as Record<string, unknown>);
    Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1]!), 0);
    } catch {
      /* datos mal formados: se ignoran */
    }
  }
  return out;
}

export function parsePage(html: string, pageUrl: string): Parsed {
  const base = (() => {
    try {
      return new URL(attr(tags(html, 'base')[0] ?? '', 'href') || pageUrl, pageUrl);
    } catch {
      return new URL(pageUrl);
    }
  })();
  const absolute = (href: string): string => {
    try {
      const u = new URL(href, base);
      u.hash = '';
      return /^https?:$/.test(u.protocol) ? u.toString() : '';
    } catch {
      return '';
    }
  };
  const meta = (name: string) => attr(tags(html, 'meta').find((t) => [attr(t, 'name'), attr(t, 'property')].some((v) => v.toLowerCase() === name)) ?? '', 'content');
  const visible = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|svg|head|select)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const lines = visible
    .replace(/\s+/g, ' ')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n## ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/?(?:p|div|section|article|header|footer|nav|main|aside|ul|ol|table|tr|td|th|br|hr|h[1-6]|li|dt|dd|form|address|blockquote|figure|center|button|label)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .split('\n')
    .map(decode)
    .filter((l) => /[\p{L}\d]{2}/u.test(l));
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').slice(0, 200);

  const anchors = tags(visible, 'a').map((t) => attr(t, 'href'));
  const phones = anchors.filter((h) => /^tel:/i.test(h)).map((h) => h.slice(4).replace(/[^\d+]/g, ''));
  const whatsapp = anchors.map((h) => /(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:[^#]*&)?phone=)\+?(\d{8,15})/i.exec(h)?.[1] ?? '');
  const emails = [...anchors.filter((h) => /^mailto:/i.test(h)).map((h) => h.slice(7).split('?')[0]!), ...(lines.join(' ').match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [])];
  for (const l of lines) {
    if (/tel[eé]f|cel(ular)?\b|ll[aá]ma|fono|whatsapp|contact|central/i.test(l)) phones.push(...(l.match(/\+?\(?\d[\d\s().-]{6,16}\d/g) ?? []).map((p) => p.replace(/[^\d+]/g, '')));
  }

  const addresses = lines.filter((l) => l.length < 200 && ADDRESS.test(l));
  const hours = lines.filter((l) => l.length < 200 && HOURS.test(l));
  const logos: string[] = [];
  const text = (v: unknown): string => (typeof v === 'string' ? decode(v) : '');
  for (const d of jsonLd(html)) {
    if (text(d['telephone'])) phones.push(text(d['telephone']).replace(/[^\d+]/g, ''));
    if (text(d['email'])) emails.push(text(d['email']).replace(/^mailto:/i, ''));
    if (text(d['streetAddress'])) addresses.push([d['streetAddress'], d['addressLocality']].map(text).filter(Boolean).join(', '));
    for (const h of [d['openingHours']].flat()) if (text(h)) hours.push(text(h));
    if (d['opens'] && d['closes']) hours.push(`${[d['dayOfWeek']].flat().map((x) => text(x).split('/').pop()).join(', ')}: ${text(d['opens'])} a ${text(d['closes'])}`);
    const logo = d['logo'] as { url?: unknown } | string | undefined;
    if (logo) logos.push(absolute(text(typeof logo === 'object' ? logo.url : logo)));
  }

  const images: Parsed['images'] = [];
  const share = meta('og:image');
  if (share) images.push({ url: absolute(share), alt: 'Imagen principal' });
  for (const t of tags(visible, 'img')) {
    const set = (attr(t, 'srcset') || attr(t, 'data-srcset')).split(/,\s+/).map((s) => s.trim().split(/\s+/)).sort((a, b) => Number.parseFloat(b[1] ?? '0') - Number.parseFloat(a[1] ?? '0'))[0]?.[0];
    const src = absolute(set || attr(t, 'data-src') || attr(t, 'data-lazy-src') || attr(t, 'src'));
    if (!src) continue;
    if (/logo/i.test(t)) logos.push(src);
    else if (!/icon|sprite|pixel|loader|placeholder|captcha|banner-?cookie|avatar|flag|payment|visa|mastercard/i.test(src)) images.push({ url: src, alt: attr(t, 'alt').slice(0, 150) });
  }
  for (const m of visible.matchAll(/background(?:-image)?\s*:[^;"']*url\(\s*(?:&quot;|["'])?([^"')&]+)/gi)) images.push({ url: absolute(m[1]!), alt: '' });
  const icon = tags(html, 'link').find((t) => /apple-touch-icon/i.test(attr(t, 'rel')));
  if (icon) logos.push(absolute(attr(icon, 'href')));

  const offers = OFFER.test(`${pageUrl} ${title}`) ? lines.filter((l) => /^(## |- )/.test(l)) : [];
  // En la portada, lo que sigue a un título de servicios.
  lines.forEach((l, i) => {
    if (l.startsWith('## ') && OFFER.test(l)) offers.push(...lines.slice(i + 1, i + 15).filter((x) => /^(## |- )/.test(x)));
  });
  return {
    page: { url: pageUrl, title, description: (meta('description') || meta('og:description')).slice(0, 400), lines },
    links: [...anchors, ...tags(html, 'frame|iframe').map((t) => attr(t, 'src'))].map(absolute).filter(Boolean),
    phones,
    whatsapp,
    emails,
    social: anchors.filter((h) => SOCIAL.test(h)),
    addresses,
    hours,
    services: offers.map((l) => l.replace(/^(## |- )/, '')).filter((l) => l.length >= 3 && l.length <= 90 && !MENU.test(l)),
    logos: logos.filter(Boolean),
    images: images.filter((i) => i.url),
  };
}

// ---------- Recorrido ----------
const SKIP = /\.(pdf|jpe?g|png|gif|webp|svg|zip|rar|docx?|xlsx?|mp[34])$|login|signin|logout|register|registro|carrito|\/cart|checkout|mi-cuenta|my-account|wp-admin|wp-json|\/feed|add-to-cart|privacidad|reclamaciones|terminos|t[eé]rminos|politica|cookies|\/tag\/|\/author\//i;
const LANG = /[?&]lang=(?!es)|^\/(en|pt|fr)(\/|$)/i;
const PREFER = [/contact|ubica|sede|local|horario/i, /servicio|product|carta|menu|tratamiento|especialidad|catalog|tienda/i, /nosotros|quienes|about|historia|empresa/i, /galer|precio|promo|trabajos|proyectos/i];
const host = (u: URL | string) => new URL(u).hostname.replace(/^www\./, '');

class Reader {
  readonly #deps: SiteDeps;
  readonly #signal: AbortSignal;
  readonly #robots = new Map<string, Robots | null>();
  #delay = PAUSE_MS;
  #first = true;
  constructor(deps: SiteDeps, signal: AbortSignal) {
    this.#deps = deps;
    this.#signal = signal;
  }
  async #get(url: string, accept: string, maxBytes: number): Promise<Visit> {
    if (!this.#first) await (this.#deps.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(this.#delay);
    this.#first = false;
    this.#signal.throwIfAborted();
    return visitPublic(url, { ...this.#deps, accept, maxBytes, userAgent: USER_AGENT, signal: this.#signal });
  }
  /** null: el sitio falla al dar robots.txt, y entonces no se lee nada. */
  async #robotsFor(url: URL): Promise<Robots | null> {
    if (!this.#robots.has(url.origin)) {
      const r = await this.#get(`${url.origin}/robots.txt`, 'text/plain', 512 * 1024);
      const robots = r.status >= 500 ? null : r.status === 200 && !/html/i.test(r.type) ? parseRobots(r.body.toString('utf8')) : { rules: [], delayMs: 0 };
      this.#robots.set(url.origin, robots);
      if (robots) this.#delay = Math.max(this.#delay, robots.delayMs);
    }
    return this.#robots.get(url.origin)!;
  }
  /** Devuelve null si robots.txt no lo permite, también tras una redirección. */
  async read(raw: string, accept: string, maxBytes: number): Promise<Visit | null> {
    const url = await assertPublicUrl(raw, this.#deps.resolve);
    const robots = await this.#robotsFor(url);
    if (!robots || !robotsAllow(robots, url)) return null;
    const r = await this.#get(url.toString(), accept, maxBytes);
    const final = new URL(r.url);
    if (final.toString() === url.toString()) return r;
    const after = await this.#robotsFor(final);
    return after && robotsAllow(after, final) ? r : null;
  }
}

const reason = (e: unknown): string => (e instanceof ProjectError ? e.message : 'No se pudo leer.');

export async function readSite(raw: string, signal: AbortSignal, deps: SiteDeps = {}): Promise<{ info: SiteInfo; reader: Reader }> {
  const reader = new Reader(deps, signal);
  const home = await reader.read(raw, 'text/html,application/xhtml+xml', 2 * 1024 * 1024);
  if (!home) throw new ProjectError(409, 'La web pide en robots.txt que no la lean programas automáticos.');
  if ([401, 403, 429].includes(home.status)) throw new ProjectError(409, 'La web bloquea las visitas automáticas.');
  if (home.status >= 400) throw new ProjectError(409, `La web respondió con error ${home.status}.`);
  if (home.type && !/html/i.test(home.type)) throw new ProjectError(409, 'La dirección no es una página web.');
  const site = host(home.url);
  const parsed = [parsePage(decodeBody(home.body, home.type), home.url)];
  const notes: string[] = [];
  const seen = new Set([raw, home.url, home.url.replace(/\/$/, '')]);
  const read = new Set([home.url]);
  const queue: { url: string; score: number }[] = [];
  const enqueue = (links: string[]) => {
    for (const l of links) {
      if (seen.has(l) || seen.has(l.replace(/\/$/, '')) || host(l) !== site || [SKIP, LANG].some((re) => re.test(decodeURI(new URL(l).pathname + new URL(l).search)))) continue;
      seen.add(l);
      const at = PREFER.findIndex((re) => re.test(l));
      queue.push({ url: l, score: at < 0 ? PREFER.length : at });
    }
  };
  const safeEnqueue = (links: string[]) => {
    for (const l of links) {
      try {
        enqueue([l]);
      } catch {
        /* enlace mal escrito */
      }
    }
  };
  safeEnqueue(parsed[0]!.links);
  let blocked = 0;
  while (queue.length && parsed.length < MAX_PAGES && !signal.aborted) {
    // Se alternan los temas para no gastar el cupo solo en productos.
    const used = parsed.slice(1).map((p) => PREFER.findIndex((re) => re.test(p.page.url)));
    queue.sort((a, b) => used.filter((u) => u === a.score).length - used.filter((u) => u === b.score).length || a.score - b.score);
    const next = queue.shift()!;
    try {
      const r = await reader.read(next.url, 'text/html,application/xhtml+xml', 2 * 1024 * 1024);
      if (!r) blocked++;
      else if (r.status === 429) break;
      else if (r.status < 400 && /html/i.test(r.type || 'html') && host(r.url) === site && !read.has(r.url)) {
        read.add(r.url);
        const p = parsePage(decodeBody(r.body, r.type), r.url);
        parsed.push(p);
        safeEnqueue(p.links);
      }
    } catch {
      /* una página que falla no detiene la lectura */
    }
  }
  if (blocked) notes.push(`Páginas que no se leyeron porque robots.txt no lo permite: ${blocked}.`);
  if (parsed.reduce((n, p) => n + p.page.lines.join(' ').length, 0) < 300) notes.push('La web muestra casi todo con JavaScript o con imágenes: se pudo leer muy poco texto.');

  // Menús y pies se repiten en cada página: se dejan solo la primera vez.
  const shown = new Set<string>();
  const pages = parsed.map((p) => ({ ...p.page, lines: p.page.lines.filter((l) => !shown.has(l) && shown.add(l)) }));
  const all = <K extends 'phones' | 'whatsapp' | 'emails' | 'social' | 'addresses' | 'hours' | 'services' | 'logos'>(k: K) => parsed.flatMap((p) => p[k]);
  const logo = all('logos')[0] ?? '';
  const images = [...new Map(parsed.flatMap((p) => p.images).filter((i) => i.url !== logo).map((i) => [i.url, i])).values()];
  return {
    reader,
    info: {
      url: home.url,
      checkedAt: new Date().toISOString(),
      pages,
      phones: unique(all('phones').filter((p) => /^\+?\d{7,13}$/.test(p)), 6),
      whatsapp: unique(all('whatsapp'), 3),
      emails: unique(all('emails').filter((e) => /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(e) && !/\.(png|jpe?g|gif|webp|svg)$/i.test(e)), 4),
      social: unique(all('social'), 6),
      addresses: unique(all('addresses').map((l) => l.replace(/^(## |- )/, '').replace(/^[^\p{L}\d]+/u, '')), 6),
      hours: unique(all('hours').map((l) => l.replace(/^(## |- )/, '')), 8),
      services: unique(all('services'), 40),
      logo,
      images,
      notes,
    },
  };
}

// ---------- Catálogo JSON exportado por WebCatalog Extractor ----------
interface Imported {
  products: BusinessProduct[];
  /** Primera foto de cada producto en la web original, por posición. */
  photos: string[];
}
export function parseCatalog(raw: unknown): Imported {
  const list = (raw as { productos?: unknown } | null)?.productos;
  if (!Array.isArray(list)) throw new ProjectError(400, 'Ese archivo no es un catálogo JSON de WebCatalog Extractor.');
  const text = (v: unknown, max: number) => (typeof v === 'string' ? decode(v.replace(/<[^>]*>/g, ' ')).slice(0, max) : '');
  const price = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const rows = (list as Record<string, unknown>[]).filter((p) => p && typeof p === 'object' && text(p['name'], 200)).slice(0, 500);
  if (!rows.length) throw new ProjectError(400, 'El catálogo no tiene productos.');
  return {
    products: rows.map((p) => ({
      nombre: text(p['name'], 200),
      precio: price(p['price']),
      precioOferta: price(p['sale_price']),
      moneda: text(p['currency'], 8),
      categoria: text(p['category'], 80),
      descripcion: text(p['short_description'], 600) || text(p['description'], 600),
      imagenes: [],
    })),
    photos: rows.map((p) => ((v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v.slice(0, 1000) : ''))(Array.isArray(p['images']) ? p['images'][0] : '')),
  };
}

// ---------- Material importado, por oportunidad ----------
export const storeDir = (dataDir: string, opportunityId: string) => path.join(dataDir, 'catalogos', opportunityId);
const isComplete = (dir: string) => fs.existsSync(path.join(dir, 'textos.md'));

/** Carpeta para IA de WebCatalog Extractor. Si la demo ya existe, también queda en su carpeta. */
export function saveFolder(dataDir: string, opportunityId: string, folder: string | null, from: string): number {
  const dir = storeDir(dataDir, opportunityId);
  // Primero a una carpeta aparte: si la elegida no sirve, no se pierde lo ya importado.
  const next = `${dir}.nueva`;
  const business = importFolder(from, next);
  const hidden = [...hiddenPhotos(dir)];
  if (hidden.length) hidePhotos(next, hidden);
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    fs.renameSync(next, dir);
  } catch {
    // El antivirus puede retener un momento la carpeta recién escrita.
    fs.cpSync(next, dir, { recursive: true });
    fs.rmSync(next, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  if (folder) fs.cpSync(dir, path.join(folder, SITE_DIR), { recursive: true });
  return business.productos.length;
}

/** Solo los productos (JSON suelto): el resto se lee de la web al hacer la demo. */
export function saveCatalog(dataDir: string, opportunityId: string, folder: string | null, raw: unknown): number {
  const { products, photos } = parseCatalog(raw);
  const dir = storeDir(dataDir, opportunityId);
  writeBusiness(dir, { ...(readBusiness(dir) ?? emptyBusiness()), productos: products });
  fs.writeFileSync(path.join(dir, 'fotos.json'), JSON.stringify(photos), 'utf8');
  if (folder) writeBusiness(path.join(folder, SITE_DIR), { ...(readBusiness(path.join(folder, SITE_DIR)) ?? emptyBusiness()), productos: products });
  return products.length;
}

const MAX_PAGE_CHARS = 6000;
const pagesText = (i: SiteInfo): string =>
  `# Textos de la web actual\n\n${NOTICE}\n\n${i.pages.map((p) => `## ${p.title || p.url}\n\nPágina: ${p.url}\n\n${p.description ? `${p.description}\n\n` : ''}${p.lines.map((l) => l.replace(/^## /, '### ')).join('\n').slice(0, MAX_PAGE_CHARS)}\n\n`).join('')}`;

/** Prepara docs/negocio antes de investigar. Si algo falla, la demo sigue y queda anotado. */
export async function gatherBusiness(input: { folder: string; website: string; dataDir: string; opportunityId: string }, signal: AbortSignal, deps: SiteDeps = {}): Promise<void> {
  const target = path.join(input.folder, SITE_DIR);
  // Un relevo entre IA repite la etapa: no se vuelve a visitar la web.
  if (isComplete(target)) return;
  const stored = storeDir(input.dataDir, input.opportunityId);
  if (isComplete(stored)) {
    fs.cpSync(stored, target, { recursive: true });
    return;
  }
  const business = readBusiness(stored) ?? emptyBusiness();
  if (!input.website.trim()) {
    if (business.productos.length) writeBusiness(target, business);
    return;
  }
  const limit = AbortSignal.any([signal, AbortSignal.timeout(TOTAL_MS)]);
  try {
    const { info, reader } = await readSite(input.website, limit, deps);
    const photosFile = path.join(stored, 'fotos.json');
    const photos = fs.existsSync(photosFile) ? (JSON.parse(fs.readFileSync(photosFile, 'utf8')) as string[]) : [];
    const wanted: { url: string; alt: string; tipo: BusinessImage['tipo']; product?: BusinessProduct }[] = [
      ...(info.logo ? [{ url: info.logo, alt: 'Logo del negocio', tipo: 'logo' as const }] : []),
      ...photos.flatMap((url, n) => (url && business.productos[n] ? [{ url, alt: `Foto de ${business.productos[n]!.nombre}`, tipo: 'producto' as const, product: business.productos[n]! }] : [])).slice(0, 4),
      ...info.images.slice(0, 20).map((i) => ({ ...i, alt: i.alt || 'Sin descripción en la web', tipo: 'pagina' as const })),
    ];
    const images: BusinessImage[] = [];
    const hashes = new Set<string>();
    let count = 0;
    for (const w of wanted) {
      if (count >= MAX_IMAGES || limit.aborted) break;
      try {
        const r = await reader.read(w.url, 'image/webp,image/png,image/jpeg,image/gif', MAX_IMAGE_BYTES);
        const ext = r && r.status === 200 && !r.truncated ? imageExt(r.body) : null;
        if (!r || !ext || (w.tipo !== 'logo' && r.body.length < MIN_PHOTO_BYTES)) continue;
        const hash = createHash('sha256').update(r.body).digest('hex');
        if (hashes.has(hash)) continue;
        hashes.add(hash);
        const archivo = `imagenes/${w.tipo === 'logo' ? 'logo' : `${w.tipo}-${++count}`}.${ext}`;
        fs.mkdirSync(path.join(target, 'imagenes'), { recursive: true });
        fs.writeFileSync(path.join(target, archivo), r.body);
        images.push({ archivo, tipo: w.tipo, descripcion: w.alt, producto: w.product?.nombre ?? '' });
        w.product?.imagenes.push(archivo);
      } catch {
        /* una imagen que falla no importa */
      }
    }
    signal.throwIfAborted();
    const notes = [...info.notes, ...(images.some((i) => i.tipo === 'logo') ? [] : ['No se obtuvo el logo: pídeselo al negocio.'])];
    writeBusiness(
      target,
      { ...business, fuente: info.url, leido: info.checkedAt, contacto: { telefonos: info.phones, whatsapp: info.whatsapp, correos: info.emails, direcciones: info.addresses }, horarios: info.hours, redes: info.social, servicios: info.services, avisos: notes },
      { text: pagesText(info), images },
    );
  } catch (error) {
    signal.throwIfAborted();
    const why = `No se pudo leer ${input.website}. ${reason(error)}`;
    writeBusiness(target, { ...business, fuente: input.website, avisos: [why] }, { text: `# Textos de la web actual\n\n${why}\n`, images: [] });
  }
}
