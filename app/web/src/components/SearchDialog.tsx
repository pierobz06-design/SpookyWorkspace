import { forwardRef, useEffect, useState } from 'react';
import { api, type SearchHit } from '../lib/api';

/**
 * Búsqueda global (§29) sobre el índice FTS5 local: no usa IA ni consume tokens.
 * Se abre con el icono de lupa o Ctrl+K. Mientras no existan proyectos, clientes o
 * documentos, el índice está vacío y lo dice.
 */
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
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const trimmed = query.trim();
  let status: string | null = null;
  if (!trimmed) status = 'Busca en proyectos, clientes, documentos y memoria.';
  else if (error) status = error;
  else if (loading && !results) status = 'Buscando…';
  else if (results && results.length === 0)
    status = `Sin resultados para "${trimmed}". El índice se llenará a medida que crees proyectos, clientes y documentos.`;

  return (
    <dialog ref={ref} className="dialog" aria-label="Búsqueda global" onClose={() => setQuery('')}>
      <form method="dialog" role="search" onSubmit={(e) => e.preventDefault()}>
        <label className="visually-hidden" htmlFor="global-search">
          Buscar
        </label>
        <input
          id="global-search"
          className="search-input"
          type="search"
          placeholder="Buscar…"
          autoComplete="off"
          value={query}
          maxLength={200}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Un campo de búsqueda nativo usa Escape para borrar el texto; aquí cierra directamente.
            if (e.key === 'Escape') {
              e.preventDefault();
              e.currentTarget.closest('dialog')?.close();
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
          {results.map((r) => (
            <li key={`${r.entityType}:${r.entityId}`}>
              <div className="item-title">{r.title}</div>
              <div className="item-detail">{r.snippet}</div>
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
});
