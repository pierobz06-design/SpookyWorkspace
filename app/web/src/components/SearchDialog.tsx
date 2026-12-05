import { forwardRef, useEffect, useState } from 'react';
import { api, type SearchHit } from '../lib/api';
import { navigate } from '../lib/router';
import { IconChat, IconFolder, IconSearch } from './icons';

/**
 * Búsqueda global (§29) sobre el índice FTS5 local: no usa IA ni consume tokens.
 * Se abre con la barra de búsqueda o Ctrl+K. Busca en proyectos y mensajes.
 */

function hrefFor(hit: SearchHit): string | null {
  if (hit.entityType === 'project') return `/proyectos/${hit.entityId}`;
  if (hit.entityType === 'message') {
    const [projectId, conversationId] = hit.entityId.split(':');
    return projectId && conversationId ? `/proyectos/${projectId}?chat=${conversationId}` : null;
  }
  return null;
}

export const SearchDialog = forwardRef<HTMLDialogElement>(function SearchDialog(_props, ref) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      api
        .search(q, controller.signal)
        .then((r) => {
          setResults(r.results);
          setError(null);
        })
        .catch((e: Error) => {
          if (e.name !== 'AbortError') setError(e.message);
        })
        .finally(() => setLoading(false));
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const close = (el: HTMLElement) => el.closest('dialog')?.close();
  const trimmed = query.trim();
  let status: string | null = null;
  if (!trimmed) status = 'Busca en tus proyectos y conversaciones.';
  else if (error) status = error;
  else if (loading && !results) status = 'Buscando…';
  else if (results && results.length === 0) status = `Sin resultados para "${trimmed}".`;

  return (
    <dialog ref={ref} className="sheet search-dialog" aria-label="Búsqueda global" onClose={() => setQuery('')}>
      <form method="dialog" role="search" onSubmit={(e) => e.preventDefault()} className="search-box">
        <IconSearch size={20} />
        <label className="visually-hidden" htmlFor="global-search">
          Buscar
        </label>
        <input
          id="global-search"
          className="search-input"
          type="search"
          placeholder="Buscar"
          autoComplete="off"
          value={query}
          maxLength={200}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Un campo de búsqueda nativo usa Escape para borrar el texto; aquí cierra directamente.
            if (e.key === 'Escape') {
              e.preventDefault();
              close(e.currentTarget);
            }
          }}
        />
      </form>
      {status && (
        <p className="search-status" role="status">
          {status}
        </p>
      )}
      {results && results.length > 0 && (
        <ul className="search-results" aria-label="Resultados">
          {results.map((r) => {
            const href = hrefFor(r);
            return (
              <li key={`${r.entityType}:${r.entityId}`}>
                <a
                  href={href ?? '#'}
                  onClick={(e) => {
                    e.preventDefault();
                    if (href) navigate(href);
                    close(e.currentTarget);
                  }}
                >
                  <div className="row-title">
                    {r.entityType === 'message' ? <IconChat size={13} /> : <IconFolder size={13} />} {r.title}
                  </div>
                  <div className="row-subtitle">{r.snippet}</div>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </dialog>
  );
});
