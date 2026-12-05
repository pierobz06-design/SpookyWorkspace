import { getRows, run, transaction, type Db } from './db/database.ts';

/** Índice de búsqueda global (FTS5). Los módulos registran aquí lo que debe poder buscarse. */

export interface SearchHit {
  entityType: string;
  entityId: string;
  title: string;
  snippet: string;
}

export function indexEntity(db: Db, entityType: string, entityId: string, title: string, body: string): void {
  transaction(db, () => {
    run(db, 'DELETE FROM search_index WHERE entity_type = ? AND entity_id = ?', entityType, entityId);
    run(db, 'INSERT INTO search_index (entity_type, entity_id, title, body) VALUES (?, ?, ?, ?)', entityType, entityId, title, body);
  });
}

export function removeEntity(db: Db, entityType: string, entityId: string): void {
  run(db, 'DELETE FROM search_index WHERE entity_type = ? AND entity_id = ?', entityType, entityId);
}

/**
 * Convierte el texto del usuario en una consulta FTS5 segura: cada palabra se busca
 * como prefijo y se escapan comillas, así la sintaxis FTS no puede inyectarse.
 */
export function toFtsQuery(text: string): string | null {
  const terms = text
    .normalize('NFC')
    .split(/\s+/)
    .map((t) => t.replace(/["*^:(){}[\]]/g, '').trim())
    .filter((t) => t.length > 0)
    .slice(0, 12);
  if (terms.length === 0) return null;
  return terms.map((t) => `"${t}"*`).join(' ');
}

export function search(db: Db, text: string, limit = 20): SearchHit[] {
  const query = toFtsQuery(text);
  if (!query) return [];
  const safe = Math.min(Math.max(1, Math.trunc(limit)), 100);
  return getRows<{ entity_type: string; entity_id: string; title: string; snippet: string }>(
    db,
    `SELECT entity_type, entity_id, title, snippet(search_index, 3, '[', ']', '…', 12) AS snippet
       FROM search_index WHERE search_index MATCH ? ORDER BY rank LIMIT ?`,
    query,
    safe,
  ).map((r) => ({ entityType: r.entity_type, entityId: r.entity_id, title: r.title, snippet: r.snippet }));
}
