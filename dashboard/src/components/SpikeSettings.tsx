"use client";

// When the spike detector alerts, per app, in the same plain words as budgets.

import { useCallback, useEffect, useState } from "react";
import { type AppView, postJSON } from "@/lib/types";
import { money } from "@/lib/format";
import Fold from "@/components/Fold";
import { useAdmin } from "@/components/Me";

type Setting = { wait_minutes: number; min_usd_per_min: number };

export default function SpikeSettings() {
  const admin = useAdmin();
  const [defaults, setDefaults] = useState<Setting | null>(null);
  const [apps, setApps] = useState<Record<string, Setting>>({});
  const [form, setForm] = useState({ app: "*", wait_minutes: 5, min_usd_per_min: 0.00005 });
  const [msg, setMsg] = useState<string | null>(null);
  const [known, setKnown] = useState<string[]>([]);

  const load = useCallback(async () => {
    const r = await fetch("/api/ai/settings", { cache: "no-store" });
    if (!r.ok) return;
    const b = await r.json();
    setDefaults(b.defaults);
    setApps(b.apps ?? {});
    const st = await fetch("/api/limits/state", { cache: "no-store" })
      .then((x) => x.json())
      .catch(() => ({}));
    setKnown(((st.apps ?? []) as AppView[]).map((a) => a.app));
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
      setMsg(`Saved for ${form.app === "*" ? "every app" : form.app}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "save failed");
    }
  }

  const field = "min-h-10 rounded-md border border-border-input bg-transparent px-3";
  const name = (app: string) => (app === "*" ? "Every app" : app);
  const minutes = (apps["*"] ?? defaults)?.wait_minutes;
  return (
    <Fold title="Sudden rises in spending" now={minutes ? `We alert you when a rise lasts ${minutes} minutes` : "Loading…"}>
      <p className="mb-4 max-w-2xl text-sm text-muted">
        We learn what each app usually spends and tell you when it goes clearly above that and stays there.
      </p>
      {Object.keys(apps).length > 0 && (
        <ul className="mb-4 space-y-1 text-sm">
          {Object.entries(apps).map(([app, s]) => (
            <li key={app}>
              <b>{name(app)}</b>: alert when spending stays above usual for {s.wait_minutes} min, unless it is under {money(s.min_usd_per_min * 60)}
              /hour.
            </li>
          ))}
        </ul>
      )}
      {!admin && Object.keys(apps).length === 0 && (
        <p className="text-sm text-muted">Every app uses the default{defaults ? ` of ${defaults.wait_minutes} minutes` : ""}.</p>
      )}
      {admin && (
      <form onSubmit={save} className="flex flex-col gap-3 text-sm">
        <p className="leading-loose">
          For{" "}
          <label className="sr-only" htmlFor="sp-app">
            App
          </label>
          <select id="sp-app" className={field} value={form.app} onChange={(e) => setForm({ ...form, app: e.target.value })}>
            <option value="*">every app</option>
            {known.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          , alert me when spending stays above usual for{" "}
          <label className="sr-only" htmlFor="sp-wait">
            Minutes
          </label>
          <input
            id="sp-wait"
            className={`${field} w-20`}
            type="number"
            min={1}
            max={60}
            value={form.wait_minutes}
            onChange={(e) => setForm({ ...form, wait_minutes: Number(e.target.value) })}
          />{" "}
          minutes, but not when it costs less than ${" "}
          <label className="sr-only" htmlFor="sp-min">
            Dollars per hour
          </label>
          <input
            id="sp-min"
            className={`${field} w-24`}
            type="number"
            min={0}
            step="any"
            value={+(form.min_usd_per_min * 60).toFixed(4)}
            onChange={(e) => setForm({ ...form, min_usd_per_min: Number(e.target.value) / 60 })}
          />{" "}
          an hour.
        </p>
        <div className="flex items-center gap-3">
          <button type="submit" className="min-h-10 rounded-full bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover">
            Save
          </button>
          {msg && (
            <span role="status" className="text-muted">
              {msg}
            </span>
          )}
          {defaults && <span className="text-muted">Default: {defaults.wait_minutes} minutes.</span>}
        </div>
      </form>
      )}
    </Fold>
  );
}
