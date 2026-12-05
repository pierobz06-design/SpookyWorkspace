import { xmlEscape as x, zip } from './zip.ts';

/**
 * Generador PPTX mínimo y editable (PowerPoint, Keynote, LibreOffice, Google Slides).
 * Cada texto es un cuadro de texto real; las capturas son imágenes PNG reales.
 * Estilo sobrio (fondo claro, tipografía del sistema, mucho aire), 16:9. Sin dependencias.
 */

export interface Slide {
  kind: 'title' | 'content' | 'image' | 'section';
  title: string;
  subtitle?: string;
  bullets?: string[];
  /** PNG (captura real). */
  image?: Buffer;
  /** Etiqueta visible cuando algo es una propuesta futura y no una funcionalidad ya hecha. */
  badge?: string;
}

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const CX = 12192000;
const CY = 6858000;
const EMU_PER_PT = 12700;
const INK = '1D1D1F';
const MUTED = '6E6E73';
const ACCENT = '0071E3';
const FONT = 'Segoe UI';
const FONT_BOLD = 'Segoe UI Semibold';

function pngSize(png: Buffer): { w: number; h: number } | null {
  if (png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) return null;
  return { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
}

let shapeId = 1;
const nextId = () => ++shapeId;

interface TextOpts {
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  color?: string;
  bold?: boolean;
  anchor?: 't' | 'ctr' | 'b';
  align?: 'l' | 'ctr' | 'r';
}

function textBox(name: string, paragraphs: string[], o: TextOpts, bullets = false): string {
  const rPr = `<a:rPr lang="es-PE" sz="${o.size * 100}"${o.bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${o.color ?? INK}"/></a:solidFill><a:latin typeface="${o.bold ? FONT_BOLD : FONT}"/><a:cs typeface="${FONT}"/></a:rPr>`;
  const ps = paragraphs
    .map((t) => {
      const pPr = bullets
        ? `<a:pPr marL="342900" indent="-342900" algn="${o.align ?? 'l'}"><a:spcBef><a:spcPts val="900"/></a:spcBef><a:buClr><a:srgbClr val="${ACCENT}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr>`
        : `<a:pPr algn="${o.align ?? 'l'}"/>`;
      return `<a:p>${pPr}<a:r>${rPr}<a:t>${x(t)}</a:t></a:r></a:p>`;
    })
    .join('');
  return `<p:sp><p:nvSpPr><p:cNvPr id="${nextId()}" name="${x(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${o.x}" y="${o.y}"/><a:ext cx="${o.w}" cy="${o.h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${o.anchor ?? 't'}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${ps || `<a:p><a:endParaRPr lang="es-PE" sz="${o.size * 100}"/></a:p>`}</p:txBody></p:sp>`;
}

function rect(name: string, x0: number, y0: number, w: number, h: number, color: string): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${nextId()}" name="${x(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x0}" y="${y0}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="es-PE"/></a:p></p:txBody></p:sp>`;
}

function picture(rId: string, png: Buffer, box: { x: number; y: number; w: number; h: number }): string {
  const size = pngSize(png) ?? { w: 16, h: 9 };
  const scale = Math.min(box.w / size.w, box.h / size.h);
  const w = Math.round(size.w * scale);
  const h = Math.round(size.h * scale);
  const ox = box.x + Math.round((box.w - w) / 2);
  const oy = box.y + Math.round((box.h - h) / 2);
  return `<p:pic><p:nvPicPr><p:cNvPr id="${nextId()}" name="Captura"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${ox}" y="${oy}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="D1D1D6"/></a:solidFill></a:ln></p:spPr></p:pic>`;
}

const M = 685800; // margen lateral (0,75")

function slideXml(s: Slide, index: number, total: number, footer: string): string {
  shapeId = 1;
  const parts: string[] = [];
  if (s.kind === 'title') {
    parts.push(rect('Acento', M, 2286000, 685800, 54864, ACCENT));
    parts.push(textBox('Título', [s.title], { x: M, y: 2468880, w: CX - 2 * M, h: 1371600, size: 44, bold: true, anchor: 'b' }));
    if (s.subtitle) parts.push(textBox('Subtítulo', s.subtitle.split('\n'), { x: M, y: 4114800, w: CX - 2 * M, h: 1005840, size: 20, color: MUTED }));
  } else if (s.kind === 'section') {
    parts.push(textBox('Título', [s.title], { x: M, y: 2743200, w: CX - 2 * M, h: 1005840, size: 36, bold: true, anchor: 'ctr' }));
    if (s.subtitle) parts.push(textBox('Subtítulo', [s.subtitle], { x: M, y: 3794760, w: CX - 2 * M, h: 640080, size: 18, color: MUTED }));
  } else {
    parts.push(textBox('Título', [s.title], { x: M, y: 457200, w: CX - 2 * M, h: 777240, size: 30, bold: true, anchor: 'b' }));
    if (s.badge) parts.push(textBox('Etiqueta', [s.badge], { x: M, y: 1280160, w: CX - 2 * M, h: 320040, size: 12, color: ACCENT, bold: true }));
    const top = s.badge ? 1691640 : 1463040;
    if (s.kind === 'image' && s.image) {
      const hasText = Boolean(s.bullets?.length);
      const imgW = hasText ? Math.round((CX - 2 * M) * 0.62) : CX - 2 * M;
      parts.push(picture('rId2', s.image, { x: M, y: top, w: imgW, h: CY - top - 822960 }));
      if (hasText) parts.push(textBox('Texto', s.bullets!, { x: M + imgW + 365760, y: top, w: CX - 2 * M - imgW - 365760, h: CY - top - 822960, size: 16, color: INK }, true));
    } else {
      parts.push(textBox('Texto', s.bullets ?? [], { x: M, y: top, w: CX - 2 * M, h: CY - top - 822960, size: 20, color: INK }, true));
    }
  }
  parts.push(textBox('Pie', [footer], { x: M, y: CY - 548640, w: CX - 2 * M - 1371600, h: 274320, size: 10, color: MUTED }));
  parts.push(textBox('Número', [`${index} / ${total}`], { x: CX - M - 1371600, y: CY - 548640, w: 1371600, h: 274320, size: 10, color: MUTED, align: 'r' }));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${parts.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const THEME = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="SpookyWorkspace"><a:themeElements>
<a:clrScheme name="SpookyWorkspace"><a:dk1><a:srgbClr val="${INK}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="3A3A3C"/></a:dk2><a:lt2><a:srgbClr val="F5F5F7"/></a:lt2><a:accent1><a:srgbClr val="${ACCENT}"/></a:accent1><a:accent2><a:srgbClr val="34C759"/></a:accent2><a:accent3><a:srgbClr val="FF9F0A"/></a:accent3><a:accent4><a:srgbClr val="AF52DE"/></a:accent4><a:accent5><a:srgbClr val="FF3B30"/></a:accent5><a:accent6><a:srgbClr val="5AC8FA"/></a:accent6><a:hlink><a:srgbClr val="${ACCENT}"/></a:hlink><a:folHlink><a:srgbClr val="AF52DE"/></a:folHlink></a:clrScheme>
<a:fontScheme name="SpookyWorkspace"><a:majorFont><a:latin typeface="${FONT_BOLD}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>
<a:fmtScheme name="SpookyWorkspace"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
<a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
</a:themeElements></a:theme>`;

const EMPTY_TREE = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>';
const REL = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const RELS = (inner: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;

export function buildPptx(slides: Slide[], meta: { title: string; author?: string; footer?: string }, now = new Date()): Buffer {
  if (!slides.length) throw new Error('La presentación necesita al menos una diapositiva.');
  const iso = now.toISOString().replace(/\.\d+Z$/, 'Z');
  const footer = meta.footer ?? meta.title;
  const files: { name: string; data: string | Buffer }[] = [];
  const ct = slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('');
  files.push({
    name: '[Content_Types].xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${ct}</Types>`,
  });
  files.push({ name: '_rels/.rels', data: RELS(REL('rId1', 'officeDocument', 'ppt/presentation.xml') + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>') });
  files.push({
    name: 'docProps/core.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(meta.title)}</dc:title><dc:creator>${x(meta.author ?? '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`,
  });
  files.push({
    name: 'ppt/presentation.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${CX}" cy="${CY}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  });
  files.push({ name: 'ppt/_rels/presentation.xml.rels', data: RELS(REL('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml') + REL('rId2', 'theme', 'theme/theme1.xml') + slides.map((_, i) => REL(`rId${i + 3}`, 'slide', `slides/slide${i + 1}.xml`)).join('')) });
  files.push({
    name: 'ppt/slideMasters/slideMaster1.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${EMPTY_TREE}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  });
  files.push({ name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: RELS(REL('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml') + REL('rId2', 'theme', '../theme/theme1.xml')) });
  files.push({
    name: 'ppt/slideLayouts/slideLayout1.xml',
    data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="En blanco">${EMPTY_TREE}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  });
  files.push({ name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: RELS(REL('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')) });
  files.push({ name: 'ppt/theme/theme1.xml', data: THEME });
  let media = 0;
  slides.forEach((s, i) => {
    files.push({ name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(s, i + 1, slides.length, footer) });
    let rels = REL('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml');
    if (s.kind === 'image' && s.image) {
      media += 1;
      files.push({ name: `ppt/media/image${media}.png`, data: s.image });
      rels += REL('rId2', 'image', `../media/image${media}.png`);
    }
    files.push({ name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: RELS(rels) });
  });
  return zip(files, now);
}

export { EMU_PER_PT };
