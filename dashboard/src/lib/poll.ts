"use client";

import { useCallback, useEffect, useState } from "react";

/** Reads a JSON address now and every `everyMs`. Keeps the last good answer. */
export function usePoll<T>(url: string, everyMs: number): [T | null, () => Promise<void>] {
  const [data, setData] = useState<T | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setData(await r.json());
  }, [url]);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, everyMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load, everyMs]);
  return [data, load];
}

/** Runs one action at a time and keeps its error for showing. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "that did not work");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function ago(ms: number): string {
  const min = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}
