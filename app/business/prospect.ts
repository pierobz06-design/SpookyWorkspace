import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { getRow, run, type Db } from '../core/db/database.ts';
import { audit } from '../core/security/audit.ts';
import { ProjectError } from '../workspace/projects.ts';

/**
 * Análisis de presencia web de una empresa (§42). Una sola visita a su página pública, como un
 * navegador: sin escaneos, sin probar rutas, sin formularios ni accesos. Solo se anota lo que se
 * OBSERVA en esa página (con la URL y la fecha como fuente); las oportunidades salen de reglas
 * fijas sobre esas observaciones, nunca de suposiciones. No se guardan correos ni teléfonos
 * (minimización de datos personales): solo si existen.
 * Protección de red: solo http/https hacia direcciones públicas; cada redirección se vuelve a validar.
 */

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) SpookyWorkspace/0.1 (una visita para análisis de presencia web)';

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) {
    // new URL() escribe la IPv4 en hexadecimal: ::ffff:127.0.0.1 pasa a ser ::ffff:7f00:1.
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v.slice(7));
    if (!hex) return !net.isIPv4(v.slice(7)) || isPrivateAddress(v.slice(7));
    const [hi, lo] = [Number.parseInt(hex[1]!, 16), Number.parseInt(hex[2]!, 16)];
    return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

export type Resolver = (host: string) => Promise<string[]>;
export type Fetcher = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; headers: Headers; body: ReadableStream<Uint8Array> | null }>;

const defaultResolver: Resolver = async (host) => (await lookup(host, { all: true })).map((a) => a.address);
const defaultFetcher: Fetcher = (url, init) => fetch(url, { ...init, redirect: 'manual' });

/** Valida que la URL sea pública (no la red local ni este PC). */
export async function assertPublicUrl(raw: string, resolve: Resolver = defaultResolver): Promise<URL> {
  let url: URL;
  const trimmed = raw.trim();
  // Otro protocolo (ftp:, javascript:, file:…). «dominio:puerto» no cuenta: tras los dos puntos van dígitos.
  if (/^[a-z][a-z0-9+.-]*:(\/\/|(?!\d))/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) throw new ProjectError(400, 'Solo se analizan páginas http o https.');
  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new ProjectError(400, 'La dirección web no es válida.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ProjectError(400, 'Solo se analizan páginas http o https.');
  if (url.username || url.password) throw new ProjectError(400, 'La dirección no puede incluir usuario ni contraseña.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) throw new ProjectError(400, 'Solo se analizan páginas públicas de Internet.');
  let ips = net.isIP(host) ? [host] : await resolve(host).catch(() => []);
  // Muchos sitios solo existen con «www.» (p. ej. gob.pe): se prueba antes de rendirse.
  if (!ips.length && !net.isIP(host) && !host.startsWith('www.')) {
    ips = await resolve(`www.${host}`).catch(() => []);
    if (ips.length) url.hostname = `www.${host}`;
  }
  if (!ips.length) throw new ProjectError(400, 'No se encontró ese dominio.');
  if (ips.some(isPrivateAddress)) throw new ProjectError(400, 'Esa dirección apunta a una red privada: solo se analizan páginas públicas de Internet.');
  return url;
}

export interface WebAnalysis {
  url: string;
  finalUrl: string;
  checkedAt: string;
  status: number;
  loadMs: number;
  bytes: number;
  observations: {
    https: boolean;
    title: string;
    description: string;
    mobileViewport: boolean;
    forms: number;
    booking: boolean;
    whatsapp: boolean;
    phoneLinks: boolean;
    emailLinks: boolean;
    ecommerce: boolean;
    catalog: boolean;
    social: string[];
    generator: string;
    latestYear: number | null;
    imagesWithoutAlt: number;
    images: number;
  };
  opportunities: string[];
}

/** Observaciones a partir del HTML recibido (solo lo que está en la página). */
export function observe(html: string, finalUrl: string): WebAnalysis['observations'] {
  const lower = html.toLowerCase();
  const text = lower.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ');
  const attr = (re: RegExp) => re.exec(html)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  // <meta name="x" content="…"> en cualquier orden de atributos.
  const meta = (name: string): string => {
    for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
      const tag = m[0];
      if (new RegExp(`\\bname\\s*=\\s*["']${name}["']`, 'i').test(tag)) return (/\bcontent\s*=\s*"([^"]*)"|\bcontent\s*=\s*'([^']*)'/i.exec(tag)?.slice(1).find((v) => v !== undefined) ?? '').replace(/\s+/g, ' ').trim();
    }
    return '';
  };
  const socialHosts: Record<string, RegExp> = { Facebook: /facebook\.com\//, Instagram: /instagram\.com\//, TikTok: /tiktok\.com\//, LinkedIn: /linkedin\.com\//, YouTube: /youtube\.com\//, X: /(twitter|x)\.com\// };
  const years = [...text.matchAll(/(?:©|&copy;|copyright)[^<]{0,40}?((?:19|20)\d{2})/g)].map((m) => Number(m[1]));
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  return {
    https: finalUrl.startsWith('https://'),
    title: attr(/<title[^>]*>([\s\S]*?)<\/title>/i).slice(0, 200),
    description: meta('description').slice(0, 300),
    mobileViewport: /width\s*=\s*device-width/i.test(meta('viewport')),
    forms: (lower.match(/<form\b/g) ?? []).length,
    booking: /reserv(a|ar|e)\b|agend(a|ar)\b|cita(s)?\b|booking|calendly|turnos?\b/.test(text),
    whatsapp: /wa\.me\/|api\.whatsapp\.com|whatsapp:\/\//.test(lower),
    phoneLinks: /href=["']tel:/.test(lower),
    emailLinks: /href=["']mailto:/.test(lower),
    ecommerce: /carrito|add[-_ ]to[-_ ]cart|agregar al carrito|woocommerce|shopify|checkout/.test(lower),
    catalog: /cat[aá]logo|productos|tienda/.test(text),
    social: Object.entries(socialHosts)
      .filter(([, re]) => re.test(lower))
      .map(([n]) => n),
    generator: meta('generator').slice(0, 80) || (/wp-content\//.test(lower) ? 'WordPress' : /wix\.com|wixstatic/.test(lower) ? 'Wix' : ''),
    latestYear: years.length ? Math.max(...years) : null,
    imagesWithoutAlt: imgs.filter((i) => !/\balt=/i.test(i)).length,
    images: imgs.length,
  };
}

/** Oportunidades por reglas fijas sobre lo observado (nunca suposiciones). */
export function opportunitiesFrom(a: Pick<WebAnalysis, 'observations' | 'loadMs' | 'status'>, year = new Date().getFullYear()): string[] {
  const o = a.observations;
  const out: string[] = [];
  if (a.status >= 400) out.push(`La página respondió con error ${a.status}.`);
  if (!o.https) out.push('No usa HTTPS: el navegador la marca como «no segura».');
  if (!o.mobileViewport) out.push('No declara diseño adaptable al móvil (falta la etiqueta viewport).');
  if (a.loadMs > 3000) out.push(`Tardó ${(a.loadMs / 1000).toFixed(1)} s en responder: es lenta.`);
  if (!o.description) out.push('No tiene descripción para buscadores (meta description).');
  if (!o.booking) out.push('No se ven reservas ni citas en línea (útil si su negocio trabaja con citas).');
  if (!o.whatsapp) out.push('No tiene enlace directo a WhatsApp.');
  if (!o.forms && !o.emailLinks) out.push('No hay formulario ni correo de contacto en la página.');
  if (o.latestYear && o.latestYear < year - 1) out.push(`El año más reciente que muestra es ${o.latestYear}: podría estar desactualizada.`);
  if (o.images >= 5 && o.imagesWithoutAlt / o.images > 0.5) out.push(`${o.imagesWithoutAlt} de ${o.images} imágenes no tienen texto alternativo (accesibilidad y buscadores).`);
  return out;
}

async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<{ data: Buffer; truncated: boolean }> {
  if (!body) return { data: Buffer.alloc(0), truncated: false };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
  }
  return { data: Buffer.concat(chunks), truncated };
}

/** Fallos que también vería un navegador (un intermedio que falta no cuenta: el navegador lo completa). */
const BAD_CERTIFICATE = new Set(['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'ERR_TLS_CERT_ALTNAME_INVALID']);

export interface Visit {
  url: string;
  status: number;
  type: string;
  body: Buffer;
  truncated: boolean;
}
export interface VisitDeps {
  resolve?: Resolver;
  fetcher?: Fetcher;
}

/** Pide una dirección pública (con hasta 3 redirecciones, cada una validada). */
export async function visitPublic(raw: string, options: VisitDeps & { accept: string; maxBytes: number; userAgent?: string; signal?: AbortSignal }): Promise<Visit> {
  let url = await assertPublicUrl(raw, options.resolve);
  const fetcher = options.fetcher ?? defaultFetcher;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
  try {
    for (let hop = 0; ; hop++) {
      let res;
      try {
        res = await fetcher(url.toString(), { headers: { 'user-agent': options.userAgent ?? USER_AGENT, accept: options.accept }, signal });
      } catch (error) {
        if (BAD_CERTIFICATE.has(String((error as { cause?: { code?: unknown } }).cause?.code))) throw new ProjectError(502, 'El certificado de seguridad de la página no es válido: el navegador avisa que no es segura.');
        throw new ProjectError(502, controller.signal.aborted ? 'La página tardó demasiado en responder.' : 'No se pudo abrir la página (sin conexión o el sitio no responde).');
      }
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel();
        if (hop >= MAX_REDIRECTS) throw new ProjectError(502, 'La página redirige demasiadas veces.');
        url = await assertPublicUrl(new URL(location, url).toString(), options.resolve);
        continue;
      }
      const { data, truncated } = await readCapped(res.body, options.maxBytes);
      return { url: url.toString(), status: res.status, type: res.headers.get('content-type') ?? '', body: data, truncated };
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Una visita a la página, con lo que se observa en ella. */
export async function analyzeWebsite(raw: string, deps: VisitDeps & { now?: Date } = {}): Promise<WebAnalysis> {
  const start = Date.now();
  const r = await visitPublic(raw, { ...deps, accept: 'text/html,application/xhtml+xml', maxBytes: MAX_BYTES });
  if (r.type && !/html|xml/i.test(r.type)) throw new ProjectError(415, 'La dirección no es una página web (no devuelve HTML).');
  const loadMs = Date.now() - start;
  const observations = observe(r.body.toString('utf8'), r.url);
  const base = { status: r.status, loadMs, observations };
  const now = deps.now ?? new Date();
  return { url: raw, finalUrl: r.url, checkedAt: now.toISOString(), status: r.status, loadMs, bytes: r.body.length, observations, opportunities: opportunitiesFrom(base, now.getFullYear()) };
}

/** Analiza la web registrada de una empresa y lo deja como nota en su historial (con fuente y fecha). */
export async function analyzeCompanyWebsite(db: Db, companyId: string, deps: Parameters<typeof analyzeWebsite>[1] = {}): Promise<WebAnalysis> {
  const company = getRow<{ id: string; name: string; website: string }>(db, 'SELECT id, name, website FROM companies WHERE id = ?', companyId);
  if (!company) throw new ProjectError(404, 'La empresa no existe.');
  if (!company.website.trim()) throw new ProjectError(400, 'Registra primero la web de la empresa.');
  const a = await analyzeWebsite(company.website, deps);
  const o = a.observations;
  const seen = [o.https ? 'HTTPS' : 'sin HTTPS', o.mobileViewport ? 'adaptada al móvil' : 'no adaptada al móvil', o.booking ? 'menciona reservas o citas' : '', o.whatsapp ? 'WhatsApp' : '', o.ecommerce ? 'tienda en línea' : '', o.social.length ? `redes: ${o.social.join(', ')}` : '', o.generator ? `hecha con ${o.generator}` : '']
    .filter(Boolean)
    .join(' · ');
  const summary = `Análisis web (${a.checkedAt.slice(0, 10)}, fuente: ${a.finalUrl}): ${seen}.${a.opportunities.length ? ` Oportunidades: ${a.opportunities.join(' ')}` : ' Sin oportunidades evidentes.'}`;
  run(db, "INSERT INTO crm_activities (company_id, type, summary, created_at) VALUES (?, 'note', ?, ?)", companyId, summary.slice(0, 2000), new Date().toISOString());
  audit(db, { actor: 'usuario', action: 'crm.web_analysis', target: companyId, outcome: 'ok', details: { url: a.finalUrl, status: a.status } });
  return a;
}
