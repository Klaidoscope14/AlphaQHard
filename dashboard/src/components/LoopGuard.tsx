"use client";

// Agents stuck in a loop: what was found, and who stops them. By default the
// owner is asked; unanswered, the loop carries on.

import { useState } from "react";
import { useAdmin } from "@/components/Me";
import { ErrorText, Section, Tag, Unavailable } from "@/components/ui";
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
  stop: "Stop it automatically",
  off: "Do nothing",
};
const name = (app: string) => (app === "*" ? "Every other app" : app);

export default function LoopGuard({ apps }: { apps: string[] }) {
  const admin = useAdmin();
  const [data, load, failed] = usePoll<{ loops: Loop[]; settings: Setting[] }>("/api/loops", 3000);
  const { busy, error, run } = useAction();
  const [form, setForm] = useState<Setting>({ app: "*", repeats: 5, action: "ask" });

  const save = (app: string, setting: Setting | null) =>
    run(async () => {
      await postJSON("/api/loops", { app, setting }, "PUT");
      await load();
    });

  const settings = data?.settings ?? [];
  // Found, but below that app's number of repeats: not a loop yet.
  const limit = (app: string) => (settings.find((s) => s.app === app) ?? settings.find((s) => s.app === "*"))?.repeats ?? 5;
  const loops = (data?.loops ?? []).filter((l) => l.repeats >= limit(l.app) || l.cuts > 0);

  return (
    <Section
      label="Agents stuck in a loop"
      intro="Found when an agent calls the same tool with the same input and gets the same result, several times in a row. You choose who stops it."
    >
      {error && <ErrorText>{error}</ErrorText>}
      {failed && <Unavailable what="Stuck agents" stale={!!data} />}
      <div className="grid gap-3">
        {loops.slice(0, 5).map((l) => (
          <article key={l.id} className="card text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg tracking-tight break-all">
                {l.app} <span className="text-sm text-muted">{l.version}</span>
              </h3>
              {l.stopped_by || l.cuts > 0 ? <Tag tone="mint">Stopped</Tag> : <Tag tone="red">{l.repeats} repeats</Tag>}
            </div>
            <p className="mt-2">
              Called <b className="break-all">{l.tool}</b> {l.repeats} times with the same result. The repeats cost {usd(l.cost_usd)} in{" "}
              {l.calls} calls. Last one {ago(l.last_ms)}.
              {l.cuts > 0 && ` ${l.cuts} ${l.cuts === 1 ? "call was" : "calls were"} refused${l.stopped_by ? ` after ${l.stopped_by} stopped it` : ", as you chose"}.`}
            </p>
            {admin && !l.stopped_by && l.cuts === 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  className="btn btn-main"
                  disabled={busy}
                  onClick={() => run(async () => { await postJSON("/api/loops/stop", { id: l.id }); await load(); })}
                >
                  Stop this loop
                </button>
                <span className="text-muted">It carries on until you do. Only this stuck conversation is refused.</span>
              </div>
            )}
          </article>
        ))}

        <div className="card text-sm">
          <table className="table">
            <thead>
              <tr>
                <th>App</th>
                <th>When stuck</th>
                <th>After</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {settings.map((s) => (
                <tr key={s.app}>
                  <td className="break-all">{name(s.app)}</td>
                  <td>{WHAT[s.action]}</td>
                  <td>{s.repeats} repeats</td>
                  <td className="!text-right">
                    {admin && (
                      <>
                        <button onClick={() => setForm(s)} className="min-h-10 px-2 underline">
                          Edit
                        </button>
                        {s.app !== "*" && (
                          <button disabled={busy} onClick={() => save(s.app, null)} className="min-h-10 px-2 underline">
                            Use default
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {admin && (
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
                Repeats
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
            </form>
          )}
        </div>
      </div>
    </Section>
  );
}
