"use client";

// How long a rise must last before the spike detector alerts, per app.

import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "@/components/Me";
import { Section } from "@/components/ui";
import { postJSON } from "@/lib/types";

type Setting = { wait_minutes: number; min_usd_per_min: number };

export default function SpikeSettings() {
  const [defaults, setDefaults] = useState<Setting | null>(null);
  const [apps, setApps] = useState<Record<string, Setting>>({});
  const [form, setForm] = useState({ app: "*", wait_minutes: 5, min_usd_per_min: 0.00005 });
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/ai/settings", { cache: "no-store" });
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
      await postJSON("/api/ai/settings", { ...form }, "PUT");
      setMsg("Saved");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "save failed");
    }
  }

  const admin = useAdmin();
  return (
    <Section
      label="Spike alerts"
      intro={
        <>
          Alert when spending has very probably changed and has stayed above its expected range for this many minutes.
        {defaults && ` Default: ${defaults.wait_minutes} minutes.`}
        </>
      }
    >
      <div className="card">
      {Object.keys(apps).length > 0 && (
        <ul className="mb-3 text-sm">
          {Object.entries(apps).map(([app, s]) => (
            <li key={app}>
              {app === "*" ? "Every app" : app}: alert after {s.wait_minutes} min, ignore below ${s.min_usd_per_min}/min
            </li>
          ))}
        </ul>
      )}
      {admin && <form onSubmit={save} className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          App (* = every app)
          <input className="field" value={form.app} onChange={(e) => setForm({ ...form, app: e.target.value })} required />
        </label>
        <label className="flex flex-col gap-1">
          Wait (minutes)
          <input className="field" type="number" min={1} max={60} value={form.wait_minutes} onChange={(e) => setForm({ ...form, wait_minutes: Number(e.target.value) })} />
        </label>
        <label className="flex flex-col gap-1">
          Ignore below ($/min)
          <input className="field" type="number" min={0} step="any" value={form.min_usd_per_min} onChange={(e) => setForm({ ...form, min_usd_per_min: Number(e.target.value) })} />
        </label>
        <button type="submit" className="btn btn-main">
          Save
        </button>
        {msg && <span className="text-muted">{msg}</span>}
      </form>}
      {!admin && Object.keys(apps).length === 0 && <p className="text-sm text-muted">Every app uses the default.</p>}
      </div>
    </Section>
  );
}
