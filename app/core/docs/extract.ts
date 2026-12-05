import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';

/**
 * Extracción de texto de adjuntos (Fase 17, §35) sin dependencias: Word (.docx), PowerPoint (.pptx)
 * y PDF con texto incrustado. Así Codex y Gemini, que no abren estos formatos por sí mismos, pueden
 * leerlos. Un PDF escaneado (imagen) o con fuentes codificadas no tiene texto recuperable: se dice
 * claramente en lugar de entregar texto basura.
 */

export const MAX_TEXT_CHARS = 200_000;
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const MAX_ENTRY_BYTES = 50 * 1024 * 1024;

export interface Extracted {
  ok: boolean;
  text: string;
  /** Explicación cuando no se pudo extraer (o detalle del formato). */
  note: string;
}

export const EXTRACTABLE = ['.docx', '.pptx', '.pdf'] as const;
export const isExtractable = (name: string) => (EXTRACTABLE as readonly string[]).includes(path.extname(name).toLowerCase());

// ---------- ZIP (índice central: funciona también con descriptores de datos) ----------

export function readZip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('No es un archivo ZIP válido.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Índice ZIP dañado.');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (buf.readUInt32LE(local) !== 0x04034b50) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + size);
    if (method === 0) out.set(name, Buffer.from(body));
    else if (method === 8) out.set(name, inflateRawSync(body, { maxOutputLength: MAX_ENTRY_BYTES }));
  }
  return out;
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&amp;/g, '&');

/** Párrafos de un XML de Office: `<w:p>`/`<a:p>` con sus textos `<w:t>`/`<a:t>`, tabulaciones y saltos. */
function officeParagraphs(xml: string, ns: 'w' | 'a'): string[] {
  const paras: string[] = [];
  const pRe = new RegExp(`<${ns}:p[\\s>][\\s\\S]*?</${ns}:p>`, 'g');
  for (const m of xml.matchAll(pRe)) {
    let line = '';
    const tokRe = new RegExp(`<${ns}:t(?:\\s[^>]*)?>([\\s\\S]*?)</${ns}:t>|<${ns}:tab\\s*/>|<${ns}:br\\s*/>`, 'g');
    for (const t of m[0].matchAll(tokRe)) line += t[1] !== undefined ? decodeXml(t[1]) : t[0].includes('tab') ? '\t' : '\n';
    paras.push(line);
  }
  return paras;
}

function docxText(buf: Buffer): Extracted {
  const files = readZip(buf);
  const doc = files.get('word/document.xml');
  if (!doc) return { ok: false, text: '', note: 'El archivo no tiene el contenido de un documento de Word.' };
  const parts = [officeParagraphs(doc.toString('utf8'), 'w').join('\n')];
  for (const name of [...files.keys()].filter((n) => /^word\/(footnotes|endnotes)\.xml$/.test(n)).sort()) {
    const t = officeParagraphs(files.get(name)!.toString('utf8'), 'w').join('\n').trim();
    if (t) parts.push(`--- Notas ---\n${t}`);
  }
  return { ok: true, text: parts.join('\n\n'), note: 'Documento de Word' };
}

function pptxText(buf: Buffer): Extracted {
  const files = readZip(buf);
  const slides = [...files.keys()]
    .map((n) => ({ n, i: Number(/^ppt\/slides\/slide(\d+)\.xml$/.exec(n)?.[1]) }))
    .filter((s) => Number.isFinite(s.i))
    .sort((a, b) => a.i - b.i);
  if (!slides.length) return { ok: false, text: '', note: 'La presentación no tiene diapositivas.' };
  const out = slides.map((s) => {
    const body = officeParagraphs(files.get(s.n)!.toString('utf8'), 'a').filter((l) => l.trim()).join('\n');
    const notesFile = files.get(`ppt/notesSlides/notesSlide${s.i}.xml`);
    const notes = notesFile ? officeParagraphs(notesFile.toString('utf8'), 'a').filter((l) => l.trim() && !/^\d+$/.test(l.trim())).join('\n') : '';
    return `--- Diapositiva ${s.i} ---\n${body}${notes ? `\n(Notas: ${notes})` : ''}`;
  });
  return { ok: true, text: out.join('\n\n'), note: `Presentación de ${slides.length} diapositivas` };
}

// ---------- PDF (texto incrustado; sin OCR) ----------

interface PdfObject {
  dict: string;
  stream: Buffer | null;
}

/** Valor de una clave en un diccionario PDF: «<<…>>», «[…]», «N G R» o un token simple. */
function pdfValue(dict: string, key: string): string | null {
  const re = new RegExp(`/${key}(?![A-Za-z0-9])\\s*`, 'g');
  const m = re.exec(dict);
  if (!m) return null;
  let i = m.index + m[0].length;
  const open = dict.startsWith('<<', i) ? '<<' : dict[i] === '[' ? '[' : null;
  if (open) {
    const close = open === '<<' ? '>>' : ']';
    let depth = 0;
    const start = i;
    while (i < dict.length) {
      if (dict.startsWith(open, i)) {
        depth++;
        i += open.length;
      } else if (dict.startsWith(close, i)) {
        depth--;
        i += close.length;
        if (depth === 0) return dict.slice(start, i);
      } else i++;
    }
    return dict.slice(start);
  }
  const ref = /^(\d+)\s+(\d+)\s+R/.exec(dict.slice(i));
  if (ref) return ref[0];
  return /^[^\s/<>[\]()]+|^\/[^\s/<>[\]()]+/.exec(dict.slice(i))?.[0] ?? null;
}

const refNum = (v: string | null): number | null => (v && /^(\d+)\s+\d+\s+R$/.exec(v.trim()) ? Number(/^\d+/.exec(v.trim())![0]) : null);
const allRefs = (v: string | null): number[] => [...(v ?? '').matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));

function inflateStream(dict: string, data: Buffer): Buffer | null {
  if (!/\/Filter/.test(dict)) return data;
  // Solo compresión Flate (la habitual para texto); imágenes y otros filtros no tienen texto.
  const filters = (pdfValue(dict, 'Filter') ?? '').match(/\/\w+/g) ?? [];
  if (filters.length !== 1 || filters[0] !== '/FlateDecode') return null;
  for (const d of [data, data.subarray(0, Math.max(0, data.length - 1)), data.subarray(0, Math.max(0, data.length - 2))]) {
    try {
      return inflateSync(d, { maxOutputLength: MAX_ENTRY_BYTES });
    } catch {
      /* se prueba sin el salto de línea final */
    }
  }
  return null;
}

/** Todos los objetos del PDF, incluidos los guardados dentro de flujos de objetos (PDF 1.5+). */
function pdfObjects(buf: Buffer): Map<number, PdfObject> {
  const raw = buf.toString('latin1');
  const objs = new Map<number, PdfObject>();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const num = Number(m[1]);
    const bodyStart = m.index + m[0].length;
    const endObj = raw.indexOf('endobj', bodyStart);
    const streamAt = raw.indexOf('stream', bodyStart);
    if (streamAt >= 0 && (endObj < 0 || streamAt < endObj)) {
      const dict = raw.slice(bodyStart, streamAt);
      let start = streamAt + 6;
      if (raw[start] === '\r') start++;
      if (raw[start] === '\n') start++;
      const len = Number(pdfValue(dict, 'Length'));
      let end = Number.isFinite(len) && len > 0 && raw.startsWith('endstream', raw.indexOf('e', start + len)) ? start + len : raw.indexOf('endstream', start);
      if (end < 0) end = raw.length;
      objs.set(num, { dict, stream: buf.subarray(start, end) });
      re.lastIndex = end;
    } else {
      objs.set(num, { dict: raw.slice(bodyStart, endObj < 0 ? raw.length : endObj), stream: null });
      if (endObj >= 0) re.lastIndex = endObj;
    }
  }
  // Flujos de objetos: «n1 off1 n2 off2 …» y después los objetos.
  for (const o of [...objs.values()]) {
    if (!o.stream || !/\/Type\s*\/ObjStm/.test(o.dict)) continue;
    const data = inflateStream(o.dict, o.stream);
    if (!data) continue;
    const text = data.toString('latin1');
    const n = Number(pdfValue(o.dict, 'N'));
    const first = Number(pdfValue(o.dict, 'First'));
    const nums = text.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k < n; k++) {
      const objNum = nums[2 * k]!;
      const off = first + nums[2 * k + 1]!;
      const next = k + 1 < n ? first + nums[2 * k + 3]! : text.length;
      if (!objs.has(objNum)) objs.set(objNum, { dict: text.slice(off, next), stream: null });
    }
  }
  return objs;
}

interface CMap {
  width: number;
  map: Map<number, string>;
}

const utf16 = (hex: string) => {
  let s = '';
  for (let i = 0; i < hex.length; i += 4) s += String.fromCharCode(Number.parseInt(hex.slice(i, i + 4).padEnd(4, '0'), 16));
  return s;
};

/** Tabla ToUnicode de una fuente: código → texto. */
function parseCMap(text: string): CMap {
  const map = new Map<number, string>();
  const cs = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(text);
  const width = cs ? Math.max(1, cs[1]!.length / 2) : 2;
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(Number.parseInt(p[1]!, 16), utf16(p[2]!));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const r of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]*)>|\[([^\]]*)\])/g)) {
      const lo = Number.parseInt(r[1]!, 16);
      const hi = Math.min(Number.parseInt(r[2]!, 16), lo + 65_535);
      if (r[4] !== undefined) {
        const base = r[4];
        const baseLast = Number.parseInt(base.slice(-4) || '0', 16);
        for (let c = lo; c <= hi; c++) map.set(c, utf16(base.slice(0, -4)) + String.fromCharCode(baseLast + (c - lo)));
      } else {
        const list = [...r[5]!.matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16(x[1]!));
        list.forEach((v, k) => map.set(lo + k, v));
      }
    }
  }
  return { width, map };
}

/** Cadena literal «(…)» con sus escapes → bytes (como latin-1). */
function pdfLiteral(s: string, i: number): [string, number] {
  let out = '';
  let depth = 1;
  i++;
  while (i < s.length && depth > 0) {
    const c = s[i]!;
    if (c === '\\') {
      const n = s[i + 1]!;
      const map: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' };
      if (map[n] !== undefined) {
        out += map[n];
        i += 2;
      } else if (/[0-7]/.test(n)) {
        const oct = /^[0-7]{1,3}/.exec(s.slice(i + 1))![0];
        out += String.fromCharCode(Number.parseInt(oct, 8) & 0xff);
        i += 1 + oct.length;
      } else if (n === '\r' || n === '\n') i += n === '\r' && s[i + 2] === '\n' ? 3 : 2;
      else i += 2;
      continue;
    }
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth > 0) out += c;
    i++;
  }
  return [out, i];
}

function decodeBytes(bytes: string, cmap: CMap | undefined): string {
  if (cmap) {
    let out = '';
    for (let i = 0; i + cmap.width <= bytes.length; i += cmap.width) {
      let code = 0;
      for (let k = 0; k < cmap.width; k++) code = (code << 8) | bytes.charCodeAt(i + k);
      out += cmap.map.get(code) ?? '';
    }
    return out;
  }
  if (bytes.charCodeAt(0) === 0xfe && bytes.charCodeAt(1) === 0xff) {
    let t = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) t += String.fromCharCode((bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1));
    return t;
  }
  return bytes; // fuentes simples (WinAnsi ≈ latin-1)
}

/** Texto de un flujo de contenido, con la fuente activa (Tf) y saltos de línea por posición. */
function pdfContentText(content: string, fonts: Map<string, CMap | undefined>): string {
  let out = '';
  let font: CMap | undefined;
  const nums: number[] = [];
  let lastY: number | null = null;
  let arr: string[] | null = null;
  let strings: string[] = [];
  let name = '';
  const newline = () => {
    if (out && !out.endsWith('\n')) out += '\n';
  };
  const space = () => {
    if (out && !/\s$/.test(out)) out += ' ';
  };
  let i = 0;
  while (i < content.length) {
    const c = content[i]!;
    if (c === '%') {
      const nl = content.indexOf('\n', i);
      i = nl < 0 ? content.length : nl + 1;
      continue;
    }
    if (c === '(') {
      const [bytes, next] = pdfLiteral(content, i);
      (arr ?? strings).push(decodeBytes(bytes, font));
      i = next;
      continue;
    }
    if (c === '<' && content[i + 1] !== '<') {
      const end = content.indexOf('>', i);
      const hex = content.slice(i + 1, end < 0 ? content.length : end).replace(/\s/g, '');
      let bytes = '';
      for (let k = 0; k + 1 < hex.length; k += 2) bytes += String.fromCharCode(Number.parseInt(hex.slice(k, k + 2), 16));
      (arr ?? strings).push(decodeBytes(bytes, font));
      i = end < 0 ? content.length : end + 1;
      continue;
    }
    if (c === '<' || c === '>') {
      i += content[i + 1] === c ? 2 : 1;
      continue;
    }
    if (c === '[') {
      arr = [];
      i++;
      continue;
    }
    if (c === ']') {
      if (arr) strings.push(arr.join(''));
      arr = null;
      i++;
      continue;
    }
    if (c === '/') {
      const m = /^\/[^\s/<>[\]()%]*/.exec(content.slice(i, i + 128))!;
      name = m[0].slice(1);
      i += m[0].length;
      continue;
    }
    if (c === '-' || c === '+' || c === '.' || (c >= '0' && c <= '9')) {
      const m = /^[-+]?\d*\.?\d+/.exec(content.slice(i, i + 32));
      if (m) {
        const v = Number(m[0]);
        // Dentro de TJ, un desplazamiento grande equivale a un espacio entre palabras.
        if (arr && v < -180) arr.push(' ');
        else if (!arr) nums.push(v);
        i += m[0].length;
        continue;
      }
    }
    if (/[A-Za-z'"*]/.test(c)) {
      const op = /^[A-Za-z'"*0-9]+/.exec(content.slice(i, i + 16))![0];
      i += op.length;
      if (op === 'Tf') font = fonts.get(name);
      else if (op === 'Tj' || op === 'TJ' || op === "'" || op === '"') {
        if (op !== 'Tj' && op !== 'TJ') newline();
        out += strings.join('');
      } else if (op === 'Td' || op === 'TD') {
        const ty = nums.at(-1) ?? 0;
        if (Math.abs(ty) > 0.5) newline();
        else space();
      } else if (op === 'Tm') {
        const y = nums.at(-1) ?? 0;
        if (lastY !== null && Math.abs(y - lastY) > 0.5) newline();
        else space();
        lastY = y;
      } else if (op === 'T*') newline();
      else if (op === 'ET') space();
      strings = [];
      nums.length = 0;
      continue;
    }
    i++;
  }
  return out;
}

function pdfText(buf: Buffer): Extracted {
  const head = buf.subarray(0, 1024).toString('latin1');
  if (!head.includes('%PDF')) return { ok: false, text: '', note: 'No es un PDF válido.' };
  const objs = pdfObjects(buf);
  if ([...objs.values()].some((o) => /\/Filter\s*\/Standard\b/.test(o.dict))) return { ok: false, text: '', note: 'El PDF está protegido (cifrado): no se puede leer su texto.' };
  const resolve = (v: string | null): string | null => {
    const n = refNum(v);
    return n === null ? v : (objs.get(n)?.dict ?? null);
  };
  const cmapCache = new Map<number, CMap | undefined>();
  const fontCMap = (fontRef: number): CMap | undefined => {
    if (cmapCache.has(fontRef)) return cmapCache.get(fontRef);
    let cmap: CMap | undefined;
    const tu = refNum(pdfValue(objs.get(fontRef)?.dict ?? '', 'ToUnicode'));
    const o = tu !== null ? objs.get(tu) : undefined;
    const data = o?.stream ? inflateStream(o.dict, o.stream) : null;
    if (data) cmap = parseCMap(data.toString('latin1'));
    cmapCache.set(fontRef, cmap);
    return cmap;
  };
  // Páginas en orden: catálogo → árbol de páginas.
  const pages: number[] = [];
  const walk = (n: number, depth: number) => {
    const d = objs.get(n)?.dict ?? '';
    if (depth > 50) return;
    if (/\/Type\s*\/Page(?![s\w])/.test(d)) pages.push(n);
    else for (const k of allRefs(pdfValue(d, 'Kids'))) walk(k, depth + 1);
  };
  const root = [...objs.values()].find((o) => /\/Type\s*\/Catalog/.test(o.dict));
  const pagesRef = refNum(pdfValue(root?.dict ?? '', 'Pages'));
  if (pagesRef !== null) walk(pagesRef, 0);
  if (!pages.length) for (const [n, o] of objs) if (/\/Type\s*\/Page(?![s\w])/.test(o.dict)) pages.push(n);

  const inheritedResources = (n: number): string | null => {
    let cur: number | null = n;
    for (let d = 0; cur !== null && d < 50; d++) {
      const dict: string = objs.get(cur)?.dict ?? '';
      const r = pdfValue(dict, 'Resources');
      if (r) return resolve(r);
      cur = refNum(pdfValue(dict, 'Parent'));
    }
    return null;
  };
  const texts: string[] = [];
  for (const [index, p] of pages.entries()) {
    const fonts = new Map<string, CMap | undefined>();
    const fontDict = resolve(pdfValue(inheritedResources(p) ?? '', 'Font')) ?? '';
    for (const f of fontDict.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) fonts.set(f[1]!, fontCMap(Number(f[2])));
    const contents = pdfValue(objs.get(p)?.dict ?? '', 'Contents');
    const refs = refNum(contents) !== null && !objs.get(refNum(contents)!)?.stream ? allRefs(objs.get(refNum(contents)!)!.dict) : allRefs(contents);
    let pageText = '';
    for (const r of refs) {
      const o = objs.get(r);
      const data = o?.stream ? inflateStream(o.dict, o.stream) : null;
      if (data) pageText += pdfContentText(data.toString('latin1'), fonts) + '\n';
    }
    if (pageText.trim()) texts.push(pages.length > 1 ? `--- Página ${index + 1} ---\n${pageText.trim()}` : pageText.trim());
  }
  const text = texts
    .join('\n\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const letters = (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const odd = (text.match(/[\u0000-\u0008\u000E-\u001F�]/g) ?? []).length;
  if (letters < 20) return { ok: false, text: '', note: 'El PDF no tiene texto legible (probablemente es una imagen escaneada). Para leerlo haría falta OCR.' };
  if (odd > letters * 0.2) return { ok: false, text: '', note: 'El texto del PDF usa fuentes codificadas que no se pueden leer sin un lector completo de PDF.' };
  return { ok: true, text, note: `PDF de ${pages.length} ${pages.length === 1 ? 'página' : 'páginas'} (texto incrustado)` };
}

/** Extrae el texto de un adjunto. Nunca lanza: devuelve ok=false con la explicación. */
export function extractText(file: string, name = path.basename(file)): Extracted {
  const ext = path.extname(name).toLowerCase();
  try {
    const st = fs.statSync(file);
    if (st.size > MAX_INPUT_BYTES) return { ok: false, text: '', note: 'El archivo es demasiado grande para extraer su texto (máx. 30 MB).' };
    const buf = fs.readFileSync(file);
    const r = ext === '.docx' ? docxText(buf) : ext === '.pptx' ? pptxText(buf) : ext === '.pdf' ? pdfText(buf) : { ok: false, text: '', note: 'Formato no compatible.' };
    if (r.ok && !r.text.trim()) return { ok: false, text: '', note: 'El documento no contiene texto.' };
    if (r.text.length > MAX_TEXT_CHARS) return { ...r, text: `${r.text.slice(0, MAX_TEXT_CHARS)}\n\n[… texto recortado: el documento es muy largo]` };
    return r;
  } catch (error) {
    return { ok: false, text: '', note: `No se pudo leer el archivo: ${(error as Error).message}` };
  }
}

/**
 * Texto extraído junto al adjunto (`<adjunto>.txt`), creado una sola vez. Devuelve la ruta del texto
 * o la explicación de por qué no lo hay.
 */
export function ensureExtractedText(file: string, name: string): { textPath: string | null; note: string } {
  if (!isExtractable(name)) return { textPath: null, note: '' };
  const textPath = `${file}.txt`;
  const notePath = `${file}.nota`;
  if (fs.existsSync(textPath)) return { textPath, note: '' };
  if (fs.existsSync(notePath)) return { textPath: null, note: fs.readFileSync(notePath, 'utf8') };
  const r = extractText(file, name);
  if (r.ok) {
    fs.writeFileSync(textPath, `Texto extraído por SpookyWorkspace de «${name}» (${r.note}). Puede perder tablas, imágenes y formato.\n\n${r.text}`, 'utf8');
    return { textPath, note: '' };
  }
  fs.writeFileSync(notePath, r.note, 'utf8');
  return { textPath: null, note: r.note };
}
