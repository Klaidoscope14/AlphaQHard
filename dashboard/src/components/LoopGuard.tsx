"use client";

// Agents repeating themselves: what was found, and who stops them. By default the
// owner is asked; unanswered, the agent carries on.

import { useState } from "react";
import { useAdmin } from "@/components/Me";
import Fold from "@/components/Fold";
import { ErrorText, Tag, Unavailable } from "@/components/ui";
import { ago, useAction, usePoll } from "@/lib/poll";
import { postJSON, usd } from "@/lib/types";

type Loop = {
  id: string;
  app: string;
  version: string;
  tool: string;
  repeats: number;
  calls: number;
  cost_usd: number;
  cuts: number;
  last_ms: number;
  stopped_by: string | null;
};
type Action = "ask" | "stop" | "off";
type Setting = { app: string; repeats: number; action: Action };

const WHAT: Record<Action, string> = {
  ask: "Ask me first",
  stop: "Stop it right away",
  off: "Do nothing",
};
const name = (app: string) => (app === "*" ? "Every other app" : app);

export default function LoopGuard({ apps }: { apps: string[] }) {
  const admin = useAdmin();
  const [data, load, failed] = usePoll<{ loops: Loop[]; settings: Setting[] }>("/api/loops", 3000);
  const { busy, error, run } = useAction();
  const [form, setForm] = useState<Setting | null>(null);

  const save = (app: string, setting: Setting | null) =>
    run(async () => {
      await postJSON("/api/loops", { app, setting }, "PUT");
      await load();
      setForm(null);
    });

  const settings = data?.settings ?? [];
  // Found, but below that app's number of repeats: not a loop yet.
  const limit = (app: string) => (settings.find((s) => s.app === app) ?? settings.find((s) => s.app === "*"))?.repeats ?? 5;
  const loops = (data?.loops ?? []).filter((l) => l.repeats >= limit(l.app) || l.cuts > 0);

  const running = loops.filter((l) => !l.stopped_by && l.cuts === 0);
  const rule = settings.find((x) => x.app === "*");
  const now = !data
    ? "Loading…"
    : running.length > 0
      ? `${running[0].app} asked for the same thing ${running[0].repeats} times${running.length > 1 ? `, and ${running.length - 1} more` : ""}`
      : `None right now. ${rule?.action === "stop" ? "We stop them for you." : rule?.action === "off" ? "We don't act on them." : "We ask you first if it happens."}`;

  return (
    <Fold id="loops" title="Agents repeating themselves" now={now} urgent={running.length > 0}>
      <p className="mb-4 max-w-2xl text-sm text-muted">
        Sometimes an agent asks for the same thing again and again and gets the same answer. Every try costs money.
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      {failed && <Unavailable what="Stuck agents" stale={!!data} />}
      <div className="grid gap-3">
        {loops.slice(0, 5).map((l) => (
          <article key={l.id} className="rounded-lg border border-border p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg tracking-tight break-all">
                {l.app} <span className="text-sm text-muted">{l.version}</span>
              </h3>
              {l.stopped_by || l.cuts > 0 ? <Tag tone="mint">Stopped</Tag> : <Tag tone="red">Still going</Tag>}
            </div>
            <p className="mt-2">
              It used <b className="break-all">{l.tool}</b> {l.repeats} times in a row and got the same answer. That has cost {usd(l.cost_usd)} so
              far. Last time: {ago(l.last_ms)}.
              {l.cuts > 0 && ` ${l.cuts} ${l.cuts === 1 ? "call was" : "calls were"} refused${l.stopped_by ? ` after ${l.stopped_by} stopped it` : ", as you chose"}.`}
            </p>
            {admin && !l.stopped_by && l.cuts === 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  className="btn btn-main"
                  disabled={busy}
                  onClick={() => run(async () => { await postJSON("/api/loops/stop", { id: l.id }); await load(); })}
                >
                  Stop it
                </button>
                <span className="text-muted">This only stops the stuck conversation. The app keeps working.</span>
              </div>
            )}
          </article>
        ))}

        <div className="text-sm">
          <ul>
            {settings.map((x) => (
              <li key={x.app} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-2">
                <span>
                  <b className="break-all">{name(x.app)}:</b> {WHAT[x.action].toLowerCase()}
                  {x.action !== "off" && ` after ${x.repeats} times`}
                </span>
                {admin && (
                  <span>
                    <button onClick={() => setForm(x)} className="min-h-10 px-2 underline underline-offset-4">
                      Change
                    </button>
                    {x.app !== "*" && (
                      <button disabled={busy} onClick={() => save(x.app, null)} className="min-h-10 px-2 underline underline-offset-4">
                        Same as the rest
                      </button>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {admin && !form && apps.length > 0 && (
            <button onClick={() => setForm({ app: apps[0], repeats: 5, action: "ask" })} className="mt-2 min-h-10 underline underline-offset-4">
              Add a rule for one app
            </button>
          )}
          {admin && form && (
            <form
              className="mt-4 flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                save(form.app, form);
              }}
            >
              <label>
                App
                <select className="field mt-1 block" value={form.app} onChange={(e) => setForm({ ...form, app: e.target.value })}>
                  {["*", ...new Set([...apps, form.app].filter((a) => a !== "*"))].map((a) => (
                    <option key={a} value={a}>
                      {name(a)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                When an agent is stuck
                <select
                  className="field mt-1 block"
                  value={form.action}
                  onChange={(e) => setForm({ ...form, action: e.target.value as Action })}
                >
                  {(Object.keys(WHAT) as Action[]).map((a) => (
                    <option key={a} value={a}>
                      {WHAT[a]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                How many times
                <input
                  type="number"
                  min={3}
                  max={50}
                  className="field mt-1 block w-24"
                  value={form.repeats}
                  onChange={(e) => setForm({ ...form, repeats: Number(e.target.value) })}
                />
              </label>
              <button className="btn btn-main" disabled={busy}>
                Save
              </button>
              <button type="button" className="btn" onClick={() => setForm(null)}>
                Cancel
              </button>
            </form>
          )}
        </div>
      </div>
    </Fold>
  );
}
