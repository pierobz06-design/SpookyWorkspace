import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Carga datos y los refresca periódicamente solo mientras la ventana está visible
 * (no consume CPU ni red con la ventana minimizada). Cancela peticiones obsoletas.
 */
export function usePolling<T>(load: (signal: AbortSignal) => Promise<T>, intervalMs: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const controller = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    try {
      const result = await loadRef.current(c.signal);
      if (!c.signal.aborted) {
        setData(result);
        setError(null);
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    let timer: number | undefined;
    const schedule = () => {
      window.clearInterval(timer);
      if (document.visibilityState === 'visible') timer = window.setInterval(() => void refresh(), intervalMs);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
      schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      controller.current?.abort();
    };
  }, [intervalMs, refresh]);

  return { data, error, refresh };
}
