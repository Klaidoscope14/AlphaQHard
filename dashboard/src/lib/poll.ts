"use client";

import { useCallback, useEffect, useState } from "react";

const RETRY_MS = 5000;

/** Reads a JSON address now and every `everyMs`, sooner after a failure. Keeps
 * the last good answer. The third value says the last try failed: with no data
 * that means "could not load", never "nothing there". */
export function usePoll<T>(url: string, everyMs: number): [T | null, () => Promise<void>, boolean] {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setData(await r.json());
    setFailed(!r?.ok);
  }, [url]);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, failed ? Math.min(everyMs, RETRY_MS) : everyMs);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load, everyMs, failed]);
  return [data, load, failed];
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
