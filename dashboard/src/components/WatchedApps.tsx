"use client";

// Connected apps, rechecked every 5 minutes. If a customer's deploy puts an
// app's own AI address back, this offers Reconnect and the exact setting to
// add to their infrastructure code so it stays.

import { every } from "@/lib/live";
import { useCallback, useEffect, useState } from "react";
import { yamlFor } from "@/components/Kubernetes";
import { ErrorText, Notice, Section, Tag, type Tone } from "@/components/ui";
import { postJSON } from "@/lib/types";

type App = {
  function: string; // what we call it when connecting
  title: string;
  kind: string;
  status: "ok" | "new_version" | "disconnected" | "missing" | "no_access";
  version: string;
  auto_version: boolean;
  checked_ms: number;
  status_since_ms: number;
  setting: string;
  value: string;
};

const STATUS: Record<App["status"], { tone: Tone; text: string }> = {
  ok: { tone: "mint", text: "Connected" },
  new_version: { tone: "lavender", text: "New version" },
  disconnected: { tone: "red", text: "Disconnected by a deploy" },
  missing: { tone: "plain", text: "Deleted" },
  no_access: { tone: "red", text: "No access" },
};

const SNIPPETS = {
  CDK: (a: App) => `fn.addEnvironment("${a.setting}", "${a.value}");`,
  Terraform: (a: App) => `environment {\n  variables = {\n    ${a.setting} = "${a.value}"\n  }\n}`,
  SAM: (a: App) => `Environment:\n  Variables:\n    ${a.setting}: ${a.value}`,
};
// ECS containers take their settings as a list.
const ECS_SNIPPETS: typeof SNIPPETS = {
  CDK: (a) => `environment: { ${a.setting}: "${a.value}" }  // in addContainer`,
  Terraform: (a) => `environment = [\n  { name = "${a.setting}", value = "${a.value}" }\n]`,
  SAM: (a) => `Environment:\n  - Name: ${a.setting}\n    Value: ${a.value}`,
};

const KUBERNETES = "Kubernetes"; // we only look there

function KeepIt({ app }: { app: App }) {
  const snippets: Record<string, (a: App) => string> = app.kind === KUBERNETES ? { Deployment: yamlFor } : app.kind === "ECS service" ? ECS_SNIPPETS : SNIPPETS;
  const [tool, setTool] = useState(Object.keys(snippets)[0]);
  const [copied, setCopied] = useState(false);
  const text = snippets[tool](app);
  return (
    <details className="mt-3 text-sm" open={app.status === "disconnected"}>
      <summary className="cursor-pointer underline">Keep it connected after every deploy</summary>
      <p className="mt-2 text-muted">
        Add this to {app.title} in your infrastructure code. The address contains a secret, so treat it like a password. You can
        replace <code>{app.version}</code> with your own release number.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {Object.keys(snippets).map((t) => (
          <button key={t} onClick={() => setTool(t)} aria-pressed={t === tool} className={`mono px-2 py-1 ${t === tool ? "bg-ink text-paper" : "bg-wash"}`}>
            {t}
          </button>
        ))}
        <button
          className="mono bg-wash px-2 py-1"
          onClick={async () => {
            await navigator.clipboard.writeText(text).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="mt-2 overflow-x-auto bg-wash p-3 font-mono text-xs">{text}</pre>
    </details>
  );
}

export default function WatchedApps({ refresh }: { refresh: number }) {
  const [apps, setApps] = useState<App[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (check = false) => {
    const r = await fetch(`/api/connect/apps${check ? "?check=1" : ""}`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setApps((await r.json()).apps ?? []);
  }, []);
  useEffect(() => {
    return every(15_000, () => load());
  }, [load, refresh]);

  async function run(name: string, fn: () => Promise<unknown>) {
    setBusy(name);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "that did not work");
    } finally {
      setBusy(null);
    }
  }
  const reconnect = (name: string) =>
    run(name, async () => {
      const b = await postJSON("/api/connect/apps", { functions: [name] });
      const bad = b.results.find((r: { ok: boolean }) => !r.ok);
      if (bad) throw new Error(bad.error);
    });

  if (apps.length === 0) return null;
  return (
    <Section
      label="Connected apps"
      intro="Rechecked every 5 minutes, because a deploy can quietly undo the connection."
      aside={
        <button className="btn" disabled={busy !== null} onClick={() => run("*", () => load(true))}>
          {busy === "*" ? "Checking…" : "Check now"}
        </button>
      }
    >
      {error && <ErrorText>{error}</ErrorText>}
      <div className="grid gap-3">
        {apps.map((a) => {
          const s = STATUS[a.status] ?? STATUS.ok;
          return (
            <article key={a.function} className="card">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="break-all">
                  {a.title}{" "}
                  <span className="text-sm text-muted">
                    {a.version} · {a.kind}
                  </span>
                </h3>
                <Tag tone={s.tone}>{s.text}</Tag>
              </div>
              {a.status === "disconnected" && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Notice tone="red">Its AI calls no longer go through your budget rules and are not being counted.</Notice>
                  <button className="btn btn-main" disabled={busy !== null} onClick={() => reconnect(a.function)}>
                    {busy === a.function ? "Checking…" : a.kind === KUBERNETES ? "I've added the line, check now" : "Reconnect"}
                  </button>
                  {a.kind === KUBERNETES && (
                    <button
                      className="btn"
                      disabled={busy !== null}
                      onClick={() =>
                        run(a.function, async () => {
                          const b = await postJSON("/api/connect/disconnect", { functions: [a.function] });
                          const bad = b.results.find((r: { ok: boolean }) => !r.ok);
                          if (bad) throw new Error(bad.error);
                        })
                      }
                    >
                      Stop watching it
                    </button>
                  )}
                </div>
              )}
              {a.status === "new_version" && (
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <span>New code is running, but its costs are still filed under the old version.</span>
                  <button className="btn" disabled={busy !== null} onClick={() => reconnect(a.function)}>
                    Update version label
                  </button>
                </div>
              )}
              {a.status !== "missing" && (
                <>
                  {a.kind !== KUBERNETES && (
                  <label className="mt-3 flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={a.auto_version}
                      disabled={busy !== null}
                      onChange={(e) => {
                        const auto_version = e.target.checked;
                        run(a.function, () => postJSON("/api/connect/apps", { function: a.function, auto_version }, "PUT"));
                      }}
                    />
                    Update the version label by itself after each deploy
                  </label>
                  )}
                  <KeepIt app={a} />
                </>
              )}
            </article>
          );
        })}
      </div>
    </Section>
  );
}
