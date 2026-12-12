import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** Fetch JSON on mount and (optionally) poll it. Returns data, error, loading and a reload fn. */
export function useApi<T>(path: string | null, pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>(path);
      if (mounted.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    mounted.current = true;
    setLoading(true);
    void load();
    let t: ReturnType<typeof setInterval> | undefined;
    if (pollMs) {
      t = setInterval(() => {
        if (document.visibilityState === 'visible') void load();
      }, pollMs);
    }
    return () => {
      mounted.current = false;
      if (t) clearInterval(t);
    };
  }, [load, pollMs]);

  return { data, setData, error, loading, reload: load };
}
