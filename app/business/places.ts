import type { Db } from '../core/db/database.ts';
import { getSetting, setSetting } from '../core/settings.ts';
import { ProjectError } from '../workspace/projects.ts';

/**
 * API oficial de Google Places (Text Search). Una página de hasta 20 lugares por búsqueda.
 * Los datos se muestran con su atribución y no se guardan: solo el identificador del lugar.
 */

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';
const FIELDS = ['id', 'displayName', 'formattedAddress', 'websiteUri', 'rating', 'userRatingCount', 'googleMapsUri', 'businessStatus'].map((f) => `places.${f}`).join(',');
/** Google regala 1000 consultas de este tipo al mes; la app para en 300. */
export const MONTHLY_CAP = 300;

export interface Place {
  id: string;
  name: string;
  address: string;
  website: string;
  rating: number | null;
  ratings: number;
  mapsUrl: string;
}

export type JsonFetcher = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<Response>;

const httpUrl = (v: unknown): string => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : '');

export async function searchPlaces(db: Db, key: string, query: string, signal: AbortSignal, fetcher: JsonFetcher = fetch, now = new Date()): Promise<Place[]> {
  const month = now.toISOString().slice(0, 7);
  const usage = getSetting(db, 'places.usage');
  const count = usage.month === month ? usage.count : 0;
  if (count >= MONTHLY_CAP) throw new ProjectError(429, `Se alcanzó el tope de ${MONTHLY_CAP} consultas a Google de este mes.`);
  setSetting(db, 'places.usage', { month, count: count + 1 });
  let res: Response;
  try {
    res = await fetcher(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELDS },
      body: JSON.stringify({ textQuery: query, languageCode: 'es', regionCode: 'PE', pageSize: 20 }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
  } catch {
    throw new ProjectError(502, 'No se pudo conectar con Google Places.');
  }
  if (!res.ok) {
    await res.body?.cancel();
    if (res.status === 429) throw new ProjectError(429, 'Google Places alcanzó su límite de consultas.');
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new ProjectError(502, 'Google rechazó la consulta: revisa que la clave sea correcta y que Places API (New) esté activada.');
    throw new ProjectError(502, `Google Places respondió con error ${res.status}.`);
  }
  const data = (await res.json()) as { places?: Record<string, unknown>[] };
  return (data.places ?? []).flatMap((p) => {
    const name = (p['displayName'] as { text?: string } | undefined)?.text;
    if (typeof p['id'] !== 'string' || !name || p['businessStatus'] === 'CLOSED_PERMANENTLY') return [];
    return [
      {
        id: p['id'],
        name,
        address: typeof p['formattedAddress'] === 'string' ? p['formattedAddress'] : '',
        website: httpUrl(p['websiteUri']),
        rating: typeof p['rating'] === 'number' ? p['rating'] : null,
        ratings: typeof p['userRatingCount'] === 'number' ? p['userRatingCount'] : 0,
        mapsUrl: httpUrl(p['googleMapsUri']),
      },
    ];
  });
}
