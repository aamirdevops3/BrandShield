import { useEffect, useState } from "react";

/**
 * The single similarity rule of the app (MATCH_MIN_SCORE on the server, default 100). Fetched once from the public
 * health endpoint and shared, so every page describes the rule that is actually enforced.
 */
let cached: number | null = null;
let pending: Promise<number> | null = null;

function load(): Promise<number> {
  pending ??= fetch("/api/health")
    .then((response) => response.json())
    .then((body) => {
      cached = Number(body?.matchMinScore) || 100;
      return cached;
    })
    .catch(() => 100);
  return pending;
}

export function useMatchScore(): number {
  const [value, setValue] = useState<number>(cached ?? 100);
  useEffect(() => {
    let live = true;
    void load().then((score) => live && setValue(score));
    return () => {
      live = false;
    };
  }, []);
  return value;
}
