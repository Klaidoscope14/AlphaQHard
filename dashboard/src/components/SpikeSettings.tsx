"use client";

// How long a rise must last before the spike detector alerts, per app.

import { useCallback, useEffect, useState } from "react";
import { postJSON } from "@/lib/types";

type Setting = { wait_minutes: number; min_usd_per_min: number };

export default function SpikeSettings() {
  const [defaults, setDefaults] = useState<Setting | null>(null);
  const [apps, setApps] = useState<Record<string, Setting>>({});
  const [form, setForm] = useState({ app: "*", wait_minutes: 5, min_usd_per_min: 0.00005 });
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/ai/settings?tenant=dev", { cache: "no-store" });
    if (!r.ok) return;
    const b = await r.json();
    setDefaults(b.defaults);
    setApps(b.apps ?? {});
  }, []);
  useEffect(() => {
    const t = setTimeout(load, 0); // first load after mount
    return () => clearTimeout(t);
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await postJSON("/api/ai/settings", { tenant: "dev", ...form }, "PUT");
      setMsg("Saved");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "save failed");
    }
  }

  const field = "rounded border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700";
  return (
    <section className="mt-8 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="mb-1 font-medium">Spike alerts</h2>
      <p className="mb-3 text-sm text-zinc-500">
        Alert when spending very probably changed (Bayesian change-point detection) and has stayed above its expected range for
        this many minutes.
        {defaults && ` Default: ${defaults.wait_minutes} minutes.`}
      </p>
      {Object.keys(apps).length > 0 && (
        <ul className="mb-3 text-sm">
          {Object.entries(apps).map(([app, s]) => (
            <li key={app}>
              {app === "*" ? "Every app" : app}: alert after {s.wait_minutes} min, ignore below ${s.min_usd_per_min}/min
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={save} className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          App (* = every app)
          <input className={field} value={form.app} onChange={(e) => setForm({ ...form, app: e.target.value })} required />
        </label>
        <label className="flex flex-col gap-1">
          Wait (minutes)
          <input className={field} type="number" min={1} max={60} value={form.wait_minutes} onChange={(e) => setForm({ ...form, wait_minutes: Number(e.target.value) })} />
        </label>
        <label className="flex flex-col gap-1">
          Ignore below ($/min)
          <input className={field} type="number" min={0} step="any" value={form.min_usd_per_min} onChange={(e) => setForm({ ...form, min_usd_per_min: Number(e.target.value) })} />
        </label>
        <button type="submit" className="rounded bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700">
          Save
        </button>
        {msg && <span className="text-zinc-500">{msg}</span>}
      </form>
    </section>
  );
}
