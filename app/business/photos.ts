import fs from 'node:fs';
import path from 'node:path';
import type { JsonFetcher } from './places.ts';

/**
 * Fotos de Pexels para las demos: licencia libre para uso comercial. La app las descarga con su API
 * oficial y anota al autor de cada una. Unsplash queda fuera: su API exige enlazar las fotos desde
 * sus servidores y no permite uso automatizado.
 */

const API = 'https://api.pexels.com/v1/search';
const MAX_PHOTOS = 6;
const MAX_BYTES = 4 * 1024 * 1024;

interface Photo {
  url: string;
  photographer: string;
  photographer_url: string;
  alt: string;
  src: { large?: string };
}

export const NO_PHOTOS = 'Imágenes: no hay fotos descargadas. Crea ilustraciones SVG propias y sencillas dentro de sitio/imagenes/. No enlaces ni descargues fotos de otras webs.';

export async function downloadPhotos(folder: string, key: string | null, queries: string[], signal: AbortSignal, fetcher: JsonFetcher = fetch): Promise<string> {
  if (!key || !queries.length) return NO_PHOTOS;
  const dir = path.join(folder, 'sitio', 'imagenes');
  const each = Math.max(1, Math.floor(MAX_PHOTOS / queries.length));
  const seen = new Set<string>();
  const saved: { file: string; photo: Photo }[] = [];
  const get = (url: string, headers: Record<string, string>) => fetcher(url, { method: 'GET', headers, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
  for (const q of queries) {
    if (signal.aborted) break;
    try {
      const res = await get(`${API}?${new URLSearchParams({ query: q, locale: 'es-ES', orientation: 'landscape', per_page: String(each + 2) })}`, { Authorization: key });
      if (!res.ok) {
        await res.body?.cancel();
        if ([401, 403, 429].includes(res.status)) break;
        continue;
      }
      let left = each;
      for (const p of ((await res.json()) as { photos?: Photo[] }).photos ?? []) {
        if (!left || saved.length >= MAX_PHOTOS) break;
        const src = p.src?.large ?? '';
        if (seen.has(p.url) || !src.startsWith('https://images.pexels.com/')) continue;
        seen.add(p.url);
        const img = await get(src, {});
        if (!img.ok || !/^image\/jpeg\b/.test(img.headers.get('content-type') ?? '') || Number(img.headers.get('content-length') ?? 0) > MAX_BYTES) {
          await img.body?.cancel();
          continue;
        }
        const data = Buffer.from(await img.arrayBuffer());
        if (data.length > MAX_BYTES) continue;
        fs.mkdirSync(dir, { recursive: true });
        const file = `foto-${saved.length + 1}.jpg`;
        fs.writeFileSync(path.join(dir, file), data);
        saved.push({ file, photo: p });
        left--;
      }
    } catch {
      /* sin conexión o detenida: se sigue con lo que haya */
    }
  }
  if (!saved.length) return NO_PHOTOS;
  const one = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 120);
  fs.mkdirSync(path.join(folder, 'docs'), { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'docs', 'CREDITOS-FOTOS.md'),
    `# Créditos de las fotos\n\nFotos de Pexels (https://www.pexels.com), con su licencia de uso libre.\n\n${saved.map((s) => `- ${s.file}: foto de ${one(s.photo.photographer)} (${s.photo.photographer_url}), ${s.photo.url}\n`).join('')}`,
    'utf8',
  );
  return [
    'Imágenes disponibles, ya descargadas (usa solo las que encajen, con su texto alternativo, y no enlaces fotos de otras webs):',
    ...saved.map((s) => `- sitio/imagenes/${s.file}: ${one(s.photo.alt) || 'sin descripción'}. Autor: ${one(s.photo.photographer)}`),
    'En el pie de página pon «Fotos de Pexels» con enlace a https://www.pexels.com y los nombres de los autores. No son fotos del negocio: no lo des a entender.',
  ].join('\n');
}
