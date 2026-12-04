import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useSession } from "./session";

export function useApiQuery<T>(path: string | null, deps: unknown[] = []) {
  const { tenantId } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const response = await api<T>(path);
      if (requestRef.current === requestId) setData(response);
    } catch (caught) {
      if (requestRef.current === requestId) setError(caught instanceof Error ? caught.message : "Could not load data.");
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tenantId, ...deps]);

  return { data, error, loading, refresh: load, setData };
}
