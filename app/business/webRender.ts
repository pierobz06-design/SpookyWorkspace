import fs from 'node:fs';
import path from 'node:path';
import { emptyBusiness, readBusiness, SITE_DIR, type BusinessData } from './businessFolder.ts';
import { contrast, DESIGN_FILE, money, palette, plain, readImages, type Design, type Section } from './webDesign.ts';

/**
 * Pinta la web demo: plantilla elegida + ficha de diseño + negocio.json. Sin IA y siempre igual para
 * los mismos datos. Las reglas de seguridad (cabeceras, formularios, sin código en línea) van aquí.
 */

const ASSETS = path.join(import.meta.dirname, 'plantillas');
const TURNSTILE = 'https://challenges.cloudflare.com';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const t = (s: string) => esc(plain(s));
const clip = (s: string, max: number) => {
  const p = plain(s);
  if (p.length <= max) return p;
  const cut = p.slice(0, max);
  const dot = cut.lastIndexOf('. ');
  return dot > max * 0.4 ? cut.slice(0, dot + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
};

interface Item {
  n: number;
  name: string;
  price: string;
  before: string;
  amount: number | null;
  currency: string;
  category: string;
  detail: string;
  image: string | null;
}
interface Page {
  name: string;
  design: Design;
  business: BusinessData;
  items: Item[];
  logo: string | null;
  /** Fotos que no son de productos. */
  photos: { src: string; alt: string }[];
  credits: string[];
  whatsapp: string | null;
  phone: string | null;
  /** Sus fichas de producto dicen que incluyen dedicatoria. */
  note: boolean;
}

/** Formato internacional: los celulares peruanos se publican a veces sin el 51. */
const international = (n: string) => ((d) => (/^9\d{8}$/.test(d) ? `51${d}` : d))(n.replace(/\D/g, ''));
const waLink = (p: Page, text: string) => `https://wa.me/${p.whatsapp}?text=${encodeURIComponent(text)}`;
const showPhone = (d: string) => (/^519\d{8}$/.test(d) ? d.slice(2).replace(/(\d{3})(?=\d)/g, '$1 ') : `+${d}`);

/** El botón principal abre WhatsApp, el teléfono o el contacto: un texto que prometa otra cosa se cambia. */
function mainAction(p: Page, cls = 'boton'): string {
  const honest = /whats|escr[ií]b|ped[ií]|pide|consult|cotiz|reserv|separ|agend|contact|habl/i.test(p.design.boton) && (p.whatsapp || !/whats/i.test(p.design.boton));
  const label = honest ? t(p.design.boton) : p.whatsapp ? 'Escribir por WhatsApp' : p.phone ? 'Llamar' : 'Contacto';
  if (p.whatsapp) return `<a class="${cls}" href="${esc(waLink(p, `Hola, ${p.name}. Vi su web y quiero hacer una consulta.`))}" rel="noopener">${label}</a>`;
  if (p.phone) return `<a class="${cls}" href="tel:+${p.phone}">${label}</a>`;
  return `<a class="${cls}" href="index.html#contacto">${label}</a>`;
}

const priceTag = (i: Item) => `<p class="precio">${i.before ? `<s>${esc(i.before)}</s> ` : ''}${esc(i.price)}</p>`;

function productCard(p: Page, i: Item, detail: number): string {
  const order = p.whatsapp
    ? `<a class="pedir" data-nombre="${esc(i.name)}"${i.amount === null ? '' : ` data-precio="${i.amount}"`} data-moneda="${i.currency === 'USD' ? 'US$' : 'S/'}" href="${esc(waLink(p, `Hola, quiero pedir: ${i.name} (${i.price}).`))}" rel="noopener" aria-label="Pedir ${esc(i.name)}">Pedir</a>`
    : '';
  return `<article class="producto${i.image ? '' : ' sin-foto'}">
${i.image ? `<img src="${esc(i.image)}" alt="${esc(i.name)}" loading="lazy" decoding="async">\n` : ''}<div class="ficha"><h3>${esc(i.name)}</h3>${priceTag(i)}${i.detail ? `<p class="detalle">${esc(clip(i.detail, detail))}</p>` : ''}${order}</div>
</article>`;
}

function contactData(p: Page): string {
  const c = p.business.contacto;
  const rows: [string, string][] = [];
  if (c.direcciones.length) rows.push(['Dirección', c.direcciones.slice(0, 3).map((d) => `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(`${p.name}, ${plain(d)}`)}" rel="noopener">${t(d)}</a>`).join('<br>')]);
  if (p.business.horarios.length) rows.push(['Horario', p.business.horarios.slice(0, 7).map(t).join('<br>')]);
  if (p.whatsapp) rows.push(['WhatsApp', `<a href="${esc(waLink(p, `Hola, ${p.name}.`))}" rel="noopener">${showPhone(p.whatsapp)}</a>`]);
  if (p.phone && p.phone !== p.whatsapp) rows.push(['Teléfono', `<a href="tel:+${p.phone}">${showPhone(p.phone)}</a>`]);
  if (c.correos.length) rows.push(['Correo', `<a href="mailto:${esc(c.correos[0]!)}">${esc(c.correos[0]!)}</a>`]);
  return `<dl class="datos">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
}

const NETWORKS: [RegExp, string][] = [[/instagram\.com/i, 'Instagram'], [/facebook\.com/i, 'Facebook'], [/tiktok\.com/i, 'TikTok'], [/youtube\.com/i, 'YouTube'], [/linkedin\.com/i, 'LinkedIn']];
function networks(p: Page): string {
  const seen = new Map<string, string>();
  for (const raw of p.business.redes) {
    const url = raw.replace(/^http:/i, 'https:');
    const name = NETWORKS.find(([re]) => re.test(url))?.[1];
    if (name && /^https:\/\//i.test(url) && !seen.has(name)) seen.set(name, `<li><a href="${esc(url)}" rel="noopener">${name}</a></li>`);
  }
  return seen.size ? `<ul class="redes">${[...seen.values()].join('')}</ul>` : '';
}

const FORM = `<form method="post" action="/api/contacto" class="formulario">
<label>Nombre <input name="nombre" required maxlength="80" autocomplete="name"></label>
<label>Teléfono o correo <input name="contacto" required maxlength="120"></label>
<label>Mensaje <textarea name="mensaje" required maxlength="1000" rows="4"></textarea></label>
<div class="trampa" aria-hidden="true"><label>No llenar <input name="trampa" tabindex="-1" autocomplete="off" maxlength="50"></label></div>
<div class="cf-turnstile" data-sitekey="1x00000000000000000000AA"></div>
<p class="aviso">Al enviar aceptas el <a href="privacidad.html">aviso de privacidad</a>.</p>
<button class="boton" type="submit">Enviar mensaje</button>
</form>`;

function renderSection(p: Page, s: Section): string {
  const intro = (text?: string) => `<div class="intro"><h2>${t(s.titulo)}</h2>${text ? `<p>${t(text)}</p>` : ''}</div>`;
  if (s.tipo === 'productos') {
    const chosen = s.numeros.flatMap((n) => p.items[n - 1] ?? []);
    const seen = chosen.filter((i) => i.image);
    if (p.design.plantilla === 'vitrina') return shopProducts(p, s.titulo, s.texto, seen.length > 1 ? seen : chosen);
    return `<section class="productos" data-cantidad="${chosen.length}">${intro(s.texto)}<div class="lista">${chosen.map((i) => productCard(p, i, 110)).join('\n')}</div></section>`;
  }
  if (s.tipo === 'historia') {
    const image = p.photos[0] ?? (p.design.plantilla === 'vitrina' ? shopPhoto(p) : undefined);
    return `<section class="historia" id="historia">${intro()}<div class="texto">${s.texto.split(/\n+|(?<=\.)\s+(?=[A-ZÁÉÍÓÚ¿¡])/).reduce<string[]>((l, x) => (l.length && l.at(-1)!.length < 220 ? [...l.slice(0, -1), `${l.at(-1)} ${x}`] : [...l, x]), []).map((x) => `<p>${t(x)}</p>`).join('')}</div>${image ? (p.design.plantilla === 'vitrina' ? '<div class="marco">' : '') + `<img src="${esc(image.src)}" alt="${esc(image.alt)}" loading="lazy" decoding="async">` + (p.design.plantilla === 'vitrina' ? '</div>' : '') : ''}</section>`;
  }
  if (s.tipo === 'servicios') return `<section class="servicios" id="servicios">${intro()}<ul>${s.items.map((i) => `<li><h3>${t(i.nombre)}</h3>${i.texto ? `<p>${t(i.texto)}</p>` : ''}</li>`).join('')}</ul></section>`;
  if (s.tipo === 'pasos' && p.design.plantilla === 'vitrina') return shopSteps(p, s.titulo, s.items);
  if (s.tipo === 'pasos') return `<section class="pasos">${intro()}<ol>${s.items.map((i) => `<li><h3>${t(i.nombre)}</h3><p>${t(i.texto)}</p></li>`).join('')}</ol></section>`;
  const form = s.formulario || (!p.whatsapp && !p.phone);
  return `<section class="contacto${form ? ' con-formulario' : ''}" id="contacto"><div class="intro"><h2>${t(s.titulo)}</h2>${s.texto ? `<p>${t(s.texto)}</p>` : ''}${form ? '' : mainAction(p)}</div>${contactData(p)}${form ? FORM : ''}</section>`;
}

/** Categorías con más productos primero: así la tienda enseña lo que más vende. */
const categories = (p: Page): [string, Item[]][] => [...Map.groupBy(p.items, (i) => i.category || 'Otros')].sort((a, b) => b[1].length - a[1].length);
const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'otros';

const catalogName = (p: Page) => (p.design.plantilla === 'carta' ? 'Carta' : 'Catálogo');
function menu(p: Page): string {
  const has = (k: Section['tipo']) => p.design.secciones.some((s) => s.tipo === k);
  const links = [p.items.length ? `<a href="productos.html">${catalogName(p)}</a>` : '', has('servicios') ? '<a href="index.html#servicios">Servicios</a>' : '', has('historia') ? '<a href="index.html#historia">Nosotros</a>' : '', '<a href="index.html#contacto">Contacto</a>'];
  return `<nav aria-label="Principal">${links.filter(Boolean).join('')}</nav>`;
}
const brand = (p: Page) => `<a class="marca" href="index.html">${p.logo ? `<img src="${esc(p.logo)}" alt="">` : ''}<span>${t(p.name)}</span></a>`;
const header = (p: Page) => `<header class="cabecera">${brand(p)}${menu(p)}${mainAction(p, 'enlace-accion')}</header>`;

// ---------- Vitrina: tienda con portada que cambia, ocasiones y carruseles ----------

/** Condolencias y similares: sin movimiento ni tono de regalo. */
const SOBER = /condolenc|f[uú]nebre|funeral|sepelio|luto|difunt/i;
const sober = (i: Item) => SOBER.test(i.category);
const catalogLink = (category: string) => `productos.html#${slug(category || 'Otros')}`;
const coverItems = (p: Page): Item[] => {
  const ok = (i: Item | undefined): i is Item => Boolean(i?.image) && !sober(i!);
  const picked = p.design.fotos.map((n) => p.items[n - 1]).filter(ok);
  return (picked.length ? picked : p.items.filter(ok)).slice(0, 4);
};

function shopCover(p: Page): string {
  const d = p.design;
  const shots = [...coverItems(p).map((i) => ({ src: i.image!, alt: i.name, href: catalogLink(i.category), foot: `<span>${esc(i.name)}</span><b>${esc(i.price)}</b>` })), ...p.photos.map((f) => ({ src: f.src, alt: f.alt, href: '', foot: '' }))].slice(0, 4);
  const scene = shots
    .map((s, n) => {
      const inside = `<img src="${esc(s.src)}" alt="${esc(s.alt)}" decoding="async"${n ? ' loading="lazy"' : ' fetchpriority="high"'}>${s.foot ? `<span class="rotulo">${s.foot}</span>` : ''}`;
      return s.href ? `<a class="toma${n ? '' : ' activa'}" href="${s.href}">${inside}</a>` : `<div class="toma${n ? '' : ' activa'}">${inside}</div>`;
    })
    .join('');
  const seal = p.logo ? `<div class="sello" aria-hidden="true"><svg viewBox="0 0 200 200"><path id="aro" fill="none" d="M100 100m-76 0a76 76 0 1 1 152 0a76 76 0 1 1-152 0"/><text><textPath href="#aro" textLength="462">${`${t(p.name)} `.repeat(p.name.length > 16 ? 1 : 2)}</textPath></text></svg><img src="${esc(p.logo)}" alt=""></div>` : '';
  const delivery = p.whatsapp ? '<div class="entrega" data-entrega-portada hidden><label>¿A qué distrito? <input data-dato="distrito" maxlength="60" autocomplete="address-level3" placeholder="Escribe el distrito"></label><label>¿Para qué día? <input data-dato="fecha" type="date"></label><a class="boton" href="productos.html">Elegir</a></div>' : '';
  const strip = d.franja.length ? `<div class="franja"><p class="oculto">${d.franja.map(t).join('. ')}.</p><div class="cinta" aria-hidden="true">${`<span>${d.franja.map((f) => `<i>${t(f)}</i>`).join('')}</span>`.repeat(4)}</div></div>` : '';
  return `<section class="portada${shots.length ? '' : ' sin-foto'}"><div class="titular"><h1>${t(d.titular)}</h1><p>${t(d.bajada)}</p>${delivery}<div class="acciones">${p.items.length ? '<a class="enlace" href="productos.html">Ver todo el catálogo</a>' : ''}${mainAction(p, 'enlace')}</div></div>${shots.length ? `<div class="escena" data-escena>${scene}${seal}</div>` : ''}</section>${strip}`;
}

function shopOccasions(p: Page, groups: [string, Item[]][]): string {
  const used = new Set(coverItems(p).map((i) => i.n));
  const tiles = groups
    .slice(0, 6)
    .map(([name, l]) => ({ name, l, photo: l.find((i) => i.image && !used.has(i.n)) ?? l.find((i) => i.image) }))
    .sort((a, b) => Number(SOBER.test(a.name)) - Number(SOBER.test(b.name)));
  return `<section class="ocasiones" data-cantidad="${tiles.length}"><h2>¿Qué estás buscando?</h2><div class="mosaico">${tiles.map(({ name, l, photo }) => `<a class="ocasion${SOBER.test(name) ? ' sobria' : ''}" href="${catalogLink(name)}">${photo ? `<img src="${esc(photo.image!)}" alt="" loading="lazy" decoding="async">` : ''}<span><b>${t(name)}</b> ${l.length} ${l.length === 1 ? 'opción' : 'opciones'}</span></a>`).join('')}</div></section>`;
}

function shopProducts(p: Page, title: string, text: string | undefined, chosen: Item[]): string {
  const quiet = chosen.length > 0 && chosen.every(sober);
  const [first] = chosen;
  const more = first ? `<a class="enlace" href="${quiet ? catalogLink(first.category) : 'productos.html'}">${quiet ? `Ver todo en ${t(first.category)}` : 'Ver todo el catálogo'}</a>` : '';
  return `<section class="productos ${quiet ? 'sobria' : 'fila'}" data-cantidad="${chosen.length}"><div class="intro"><h2>${t(title)}</h2>${text ? `<p>${t(text)}</p>` : ''}${more}</div><div class="lista"${quiet ? '' : ' data-carrusel'}>${chosen.map((i) => productCard(p, i, 110)).join('\n')}</div></section>`;
}

/** Los pasos junto al mensaje que recibe el negocio, con un producto real. */
function shopSteps(p: Page, title: string, items: { nombre: string; texto: string }[]): string {
  const example = coverItems(p)[0];
  const lines = example ? ['Hola, quiero hacer este pedido:', `1 x ${example.name} (${example.price})`, 'Distrito: el que elijas', 'Día: el que elijas', ...(p.note ? ['Dedicatoria: la que escribas'] : [])] : [];
  return `<section class="pasos"><div class="camino"><h2>${t(title)}</h2><ol>${items.map((i) => `<li><h3>${t(i.nombre)}</h3><p>${t(i.texto)}</p></li>`).join('')}</ol></div>${p.whatsapp && lines.length ? `<figure class="mensaje"><figcaption>Así nos llega tu pedido</figcaption><div>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div></figure>` : ''}</section>`;
}

/** Foto para la historia: un producto que no salga ya en la portada. */
function shopPhoto(p: Page): { src: string; alt: string } | undefined {
  const used = new Set([...p.design.fotos, ...p.design.secciones.flatMap((s) => (s.tipo === 'productos' ? s.numeros : []))]);
  const free = p.items.filter((i) => i.image && !sober(i));
  const i = free.find((x) => !used.has(x.n) && !/\d{2}/.test(x.name)) ?? free[0];
  return i ? { src: i.image!, alt: i.name } : undefined;
}

/** Portada de cada plantilla. Con pie, la foto dice qué producto es y cuánto cuesta. */
function cover(p: Page): string {
  const d = p.design;
  if (d.plantilla === 'vitrina') return shopCover(p);
  const picked = d.fotos.flatMap((n) => p.items[n - 1] ?? []).filter((i) => i.image);
  const shots = [
    ...(picked.length ? picked : p.items.filter((i) => i.image).slice(0, 2)).map((i) => ({ src: i.image!, alt: i.name, foot: `${esc(i.name)} <b>${esc(i.price)}</b>` })),
    ...p.photos.map((f) => ({ src: f.src, alt: f.alt, foot: '' })),
  ].slice(0, 1);
  const figures = shots.map((s) => `<figure><img src="${esc(s.src)}" alt="${esc(s.alt)}" decoding="async">${s.foot ? `<figcaption>${s.foot}</figcaption>` : ''}</figure>`).join('');
  const words = `<div class="titular"><h1>${t(d.titular)}</h1><p>${t(d.bajada)}</p><div class="acciones">${mainAction(p)}${p.items.length ? `<a class="enlace" href="productos.html">Ver ${d.plantilla === 'carta' ? 'toda la carta' : 'todo el catálogo'}</a>` : ''}</div></div>`;
  const extra = d.plantilla === 'oficio' ? contactData(p) : '';
  return `<section class="portada${shots.length ? '' : ' sin-foto'}">${words}${figures ? `<div class="fotos">${figures}</div>` : ''}${extra}</section>`;
}

function shortcuts(p: Page): string {
  const l = categories(p);
  if (l.length < 2) return '';
  if (p.design.plantilla === 'vitrina') return shopOccasions(p, l);
  return `<nav class="categorias" aria-label="Categorías">${l.slice(0, 8).map(([name, items]) => `<a href="productos.html#${slug(name)}">${t(name)}<span> ${items.length}</span></a>`).join('')}</nav>`;
}

function layout(p: Page, o: { title: string; description: string; body: string; kind: string; form?: boolean }): string {
  const foot = `<footer class="pie"><p><b>${t(p.name)}</b>${p.business.contacto.direcciones[0] ? `<br>${t(p.business.contacto.direcciones[0])}` : ''}</p>${networks(p)}<p class="nota">Propuesta de diseño. Aún no es la web oficial del negocio.${p.credits.length ? ` <a href="https://www.pexels.com" rel="noopener">Fotos de Pexels</a>: ${p.credits.map(esc).join(', ')}.` : ''}</p></footer>`;
  return `<!doctype html>
<html lang="es-PE">
<head>
<meta charset="utf-8">
<title>${t(o.title)}</title>
<meta name="description" content="${t(o.description)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="${p.design.colores.fondo}">
${p.logo ? `<link rel="icon" href="${esc(p.logo)}">\n` : ''}<link rel="stylesheet" href="colores.css">
<link rel="stylesheet" href="base.css">
<link rel="stylesheet" href="plantilla.css">
<script src="pedido.js" defer></script>
${p.design.plantilla === 'vitrina' ? '<script src="tienda.js" defer></script>\n' : ''}${o.form ? `<script src="${TURNSTILE}/turnstile/v0/api.js" async defer></script>\n` : ''}</head>
<body class="${p.design.plantilla} ${o.kind}${contrast(p.design.colores.fondo, '#ffffff') > 1.6 ? ' oscuro' : ''}"${p.whatsapp ? ` data-whatsapp="${p.whatsapp}"` : ''}${p.design.plantilla === 'vitrina' ? ` data-entrega="${p.note ? 'dedicatoria' : 'si'}"` : ''}>
<a class="saltar" href="#contenido">Ir al contenido</a>
${header(p)}
<main id="contenido">
${o.body}
</main>
${foot}
</body>
</html>
`;
}

const headersFile = (form: boolean) => `/*
  Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'${form ? ` ${TURNSTILE}; frame-src ${TURNSTILE}` : ''}; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  X-Robots-Tag: noindex
`;

const PRIVACY = (name: string) => `<article class="legal"><h1>Aviso de privacidad</h1>
<p>${t(name)} usa los datos que escribes en el formulario (nombre, teléfono o correo y mensaje) solo para responder tu consulta.</p>
<p>Mientras esta web sea una propuesta, el formulario no guarda ni envía nada.</p>
<p>Puedes pedir ver, corregir o borrar tus datos por los medios de contacto de esta web, según la Ley 29733.</p></article>`;

function loadPage(folder: string, name: string, design: Design): Page {
  const business = readBusiness(path.join(folder, SITE_DIR)) ?? emptyBusiness();
  const images = readImages(folder);
  const known = new Set(images.map((i) => i.archivo));
  const c = business.contacto;
  const creditsFile = path.join(folder, 'docs', 'CREDITOS-FOTOS.md');
  const credits = fs.existsSync(creditsFile) ? [...fs.readFileSync(creditsFile, 'utf8').matchAll(/^- (foto-\d+\.jpg): foto de (.+?) \(/gm)].map((m) => ({ file: m[1]!, author: m[2]! })) : [];
  const stock = credits.filter((x) => fs.existsSync(path.join(folder, 'sitio', 'imagenes', x.file)));
  return {
    name,
    design,
    business,
    items: business.productos.map((x, i) => {
      const now = x.precioOferta ?? x.precio;
      return {
        n: i + 1,
        name: plain(x.nombre),
        price: now === null ? 'Precio por confirmar' : money(now, x.moneda),
        before: x.precioOferta !== null && x.precio !== null && x.precioOferta < x.precio ? money(x.precio, x.moneda) : '',
        amount: now,
        currency: x.moneda,
        category: plain(x.categoria),
        detail: plain(x.descripcion),
        image: x.imagenes.find((f) => known.has(f)) ?? null,
      };
    }),
    logo: images.find((i) => i.tipo === 'logo')?.archivo ?? null,
    photos: [...images.filter((i) => i.tipo === 'pagina').map((i) => ({ src: i.archivo, alt: /^sin descripci/i.test(i.descripcion) ? '' : plain(i.descripcion) })), ...stock.map((x) => ({ src: `imagenes/${x.file}`, alt: '' }))],
    credits: [...new Set(stock.map((x) => x.author))],
    whatsapp: c.whatsapp[0] ? international(c.whatsapp[0]) : null,
    phone: c.telefonos[0] ? international(c.telefonos[0]) : null,
    note: business.productos.some((x) => /dedicatoria/i.test(x.descripcion)),
  };
}

/** Una lista de servicios que en realidad nombra productos se pinta con sus fotos y precios. */
function namedProducts(design: Design, business: BusinessData): Design {
  const key = (s: string) => plain(s).normalize('NFD').replace(/[^\w ]/g, '').replace(/ +/g, ' ').toLowerCase();
  const numbers = new Map(business.productos.map((x, i) => [key(x.nombre), i + 1]));
  return {
    ...design,
    secciones: design.secciones.map((s) => {
      const numeros = s.tipo === 'servicios' ? s.items.flatMap((i) => numbers.get(key(i.nombre)) ?? []) : [];
      return s.tipo === 'servicios' && numeros.length === s.items.length && numeros.length <= 9 ? { tipo: 'productos' as const, titulo: s.titulo, numeros } : s;
    }),
  };
}

/** Escribe sitio/, functions/ y los documentos de la demo. */
export function renderSite(folder: string, name: string, sheet: Design): void {
  const design = namedProducts(sheet, readBusiness(path.join(folder, SITE_DIR)) ?? emptyBusiness());
  const p = loadPage(folder, name, design);
  const site = path.join(folder, 'sitio');
  const write = (rel: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), content, 'utf8');
  };
  const home = [cover(p), shortcuts(p), ...design.secciones.map((s) => renderSection(p, s))].filter(Boolean).join('\n');
  const form = home.includes('<form');
  const pages: Record<string, string> = { 'index.html': layout(p, { title: p.name, description: design.descripcion, body: home, kind: 'inicio', form }) };
  if (p.items.length) {
    const groups = categories(p);
    const body = `<div class="encabezado"><h1>${catalogName(p)}</h1>${groups.length > 1 ? `<nav class="categorias" aria-label="Categorías" data-filtros>${groups.map(([g, l]) => `<a href="#${slug(g)}">${t(g)}<span> ${l.length}</span></a>`).join('')}</nav>` : ''}</div>
${groups.map(([g, l]) => `<section class="productos todos${p.design.plantilla === 'vitrina' && l.every(sober) ? ' calma' : ''}" id="${slug(g)}"><div class="intro"><h2>${t(g)}</h2></div><div class="lista">${[...l].sort((a, b) => Number(!a.image) - Number(!b.image)).map((i) => productCard(p, i, 260)).join('\n')}</div></section>`).join('\n')}`;
    pages['productos.html'] = layout(p, { title: `${catalogName(p)} | ${p.name}`, description: `${catalogName(p)} de ${p.name}, con precios.`, body, kind: 'catalogo' });
  }
  if (form) pages['privacidad.html'] = layout(p, { title: `Privacidad | ${p.name}`, description: 'Aviso de privacidad.', body: PRIVACY(p.name), kind: 'privacidad' });

  for (const old of ['productos.html', 'privacidad.html']) if (!pages[old]) fs.rmSync(path.join(site, old), { force: true });
  for (const [file, html] of Object.entries(pages)) write(`sitio/${file}`, html);
  const all = Object.values(pages).join('\n');
  const used = new Set([...all.matchAll(/(?:src|href)="(imagenes\/[\w.-]+)"/g)].map((m) => m[1]!));
  // Copias de fotos del negocio que ya no salen en ninguna página.
  if (fs.existsSync(path.join(site, 'imagenes'))) for (const f of fs.readdirSync(path.join(site, 'imagenes'))) if (!used.has(`imagenes/${f}`) && fs.existsSync(path.join(folder, SITE_DIR, 'imagenes', f))) fs.rmSync(path.join(site, 'imagenes', f), { force: true });
  for (const f of used) {
    const from = path.join(folder, SITE_DIR, f);
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.join(site, 'imagenes'), { recursive: true });
    fs.copyFileSync(from, path.join(site, f));
  }
  write('sitio/colores.css', `:root {\n${Object.entries(palette(design.colores)).map(([k, v]) => `  --${k}: ${v};`).join('\n')}\n}\n`);
  for (const [from, to] of [['base.css', 'base.css'], [`${design.plantilla}.css`, 'plantilla.css'], ['pedido.js', 'pedido.js']] as const) fs.copyFileSync(path.join(ASSETS, from), path.join(site, to));
  fs.rmSync(path.join(site, 'letras'), { recursive: true, force: true });
  if (design.plantilla === 'vitrina') {
    fs.cpSync(path.join(ASSETS, 'letras'), path.join(site, 'letras'), { recursive: true });
    fs.copyFileSync(path.join(ASSETS, 'tienda.js'), path.join(site, 'tienda.js'));
  } else fs.rmSync(path.join(site, 'tienda.js'), { force: true });
  write('sitio/_headers', headersFile(form));
  if (form) write('functions/api/contacto.js', fs.readFileSync(path.join(ASSETS, 'contacto.js'), 'utf8'));
  else fs.rmSync(path.join(folder, 'functions', 'api', 'contacto.js'), { force: true });
  write(DESIGN_FILE, `${JSON.stringify(design, null, 2)}\n`);
  write(
    'README.md',
    `# Web demo de ${p.name}

Propuesta privada. Para verla, abre sitio/index.html en el navegador.

Contenido
- sitio/: la web. No necesita instalar nada.
- docs/negocio/: datos y fotos del negocio con los que se armó.
- docs/diseno.json: plantilla, colores y textos elegidos.
- docs/FUENTES.md: de dónde salió la información.
${form ? '- functions/: recibe el formulario. Mientras no se configure, responde que es una demo y no guarda nada.\n' : ''}
Antes de publicar
- El negocio debe dar permiso para usar sus textos, fotos y logo.
- Confirmar con el negocio precios y horarios.
- Quitar la etiqueta noindex de cada página y la línea X-Robots-Tag de sitio/_headers.
${form ? '- Crear una clave de Turnstile, cambiar data-sitekey y guardar la clave secreta como TURNSTILE_SECRET en el alojamiento.\n' : ''}`,
  );
}
