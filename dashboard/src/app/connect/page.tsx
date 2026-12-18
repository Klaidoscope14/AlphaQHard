"use client";

// Connect wizard: AWS account ID -> one-click stack -> tick AI apps -> first cost.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAdmin, useMe } from "@/components/Me";
import WatchedApps from "@/components/WatchedApps";
import { ErrorText, Page, Tag } from "@/components/ui";
import { postJSON } from "@/lib/types";

type Connection = {
  account_id: string;
  region: string;
  provider: string;
  status: "waiting" | "connected";
};
type Candidate = {
  name: string; // what we call it when connecting
  title: string;
  kind: string;
  runtime: string;
  language: string;
  score: number;
  clues: string[];
  recommended: boolean;
  connected: boolean;
};
type Result = { function: string; ok: boolean; error?: string };

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="card">
      <h2 className="mb-3 flex items-center gap-3 text-xl tracking-tight">
        <span
          className={`mono flex h-6 w-6 items-center justify-center ${
            done ? "bg-mint text-mint-ink" : "bg-ink text-paper"
          }`}
        >
          {done ? "✓" : n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function ConnectPage() {
  const [account, setAccount] = useState("");
  const [provider, setProvider] = useState("hive");
  const [upstream, setUpstream] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [conn, setConn] = useState<Connection | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [apps, setApps] = useState<Candidate[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Result[] | null>(null);
  const [firstCall, setFirstCall] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changes, setChanges] = useState(0);
  const admin = useAdmin();
  const me = useMe();
  const connectedAt = useRef<number | null>(null);

  const checkStatus = useCallback(async () => {
    try {
      const r = await fetch(`/api/connect/status`, { cache: "no-store" });
      const b = await r.json();
      if (b.connection) setConn(b.connection);
      setDetail(b.detail ?? (b.stack_status ? `Stack: ${b.stack_status}` : null));
    } catch {
      /* keep polling */
    }
  }, []);

  // Poll while waiting for the customer's stack.
  useEffect(() => {
    const first = setTimeout(checkStatus, 0);
    const id = setInterval(() => {
      if (conn?.status !== "connected") checkStatus();
    }, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [checkStatus, conn?.status]);

  // After connecting apps, wait for their first AI call to show up.
  useEffect(() => {
    if (!results?.some((r) => r.ok)) return;
    // ECS services are named ecs:<cluster>/<service> here, but <service> in costs.
    const names = new Set(results.filter((r) => r.ok).map((r) => r.function.replace(/^ecs:.*\//, "")));
    const id = setInterval(async () => {
      const c = await fetch(`/api/costs`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      const hit = c?.recent?.find((x: { app: string; ts_ms: number }) => names.has(x.app) && x.ts_ms >= (connectedAt.current ?? 0));
      if (hit) {
        setFirstCall(hit.app);
        clearInterval(id);
      }
    }, 3000);
    return () => clearInterval(id);
  }, [results]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const b = await postJSON("/api/connect/start", { account_id: account.trim(), provider, upstream: provider === "other" ? upstream.trim() : "" });
      setLink(b.connect_url);
      setConn(b.connection);
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not start");
    } finally {
      setBusy(false);
    }
  }

  async function discover() {
    setBusy(true);
    setError(null);
    try {
      const b = await fetch(`/api/connect/discover`, { cache: "no-store" }).then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        return j;
      });
      setApps(b.functions);
      setTicked(new Set((b.functions as Candidate[]).filter((f) => f.recommended && !f.connected).map((f) => f.name)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not look for apps");
    } finally {
      setBusy(false);
    }
  }

  async function connectApps() {
    setBusy(true);
    setError(null);
    try {
      connectedAt.current = Date.now();
      const b = await postJSON("/api/connect/apps", { functions: [...ticked] });
      setResults(b.results);
      setChanges((n) => n + 1);
      discover();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not connect apps");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(name: string) {
    if (!window.confirm(`Point ${name} back at its own AI address?`)) return;
    await postJSON("/api/connect/disconnect", { functions: [name] }).catch(() => {});
    setChanges((n) => n + 1);
    discover();
  }

  const connected = conn?.status === "connected";
  return (
    <Page narrow title="Connect your AWS account" intro="About two minutes. No code changes, any language.">
      {error && <ErrorText>{error}</ErrorText>}
      {me && !admin ? (
        <p className="card text-sm">Only admins can connect AWS accounts and apps.</p>
      ) : (
      <div className="space-y-3">
      <Step n={1} title="Your AWS account" done={!!conn}>
        {!connected && <form onSubmit={start} className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Account ID (12 digits)
            <input className="field" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="123456789012" inputMode="numeric" />
          </label>
          <label className="flex flex-col gap-1">
            AI provider
            <select className="field" value={provider} onChange={(e) => setProvider(e.target.value)}>
              <option value="hive">Hive</option>
              <option value="openai">OpenAI</option>
              <option value="other">Another (OpenAI-compatible)</option>
            </select>
          </label>
          {provider === "other" && (
            <label className="flex flex-col gap-1">
              Its address
              <input className="field" type="url" required value={upstream} onChange={(e) => setUpstream(e.target.value)} placeholder="https://api.example.com/v1" />
            </label>
          )}
          <button disabled={busy || !/^\d{12}$/.test(account.trim())} className="btn btn-main">
            Continue
          </button>
        </form>}
        {conn && (
          <p className="mt-2 text-sm text-muted">
            Account {conn.account_id} in {conn.region}.
            {conn.provider !== "hive" && " Add your models' prices on the Settings page, so their costs can be counted."}
          </p>
        )}
      </Step>

      <Step n={2} title="Create our stack in your account (one click)" done={connected}>
        {link ? (
          <div className="space-y-2 text-sm">
            <a href={link} target="_blank" rel="noreferrer" className="btn btn-main">
              Open in AWS Console
            </a>
            <p className="text-muted">
              Press <b>Create stack</b> there. It adds our proxy, and a permission role only our platform can use (with your secret ID).
              You can remove it all by deleting the stack.
            </p>
          </div>
        ) : (
          !connected && <p className="text-sm text-muted">Enter your account ID first.</p>
        )}
        <p className="mt-2 text-sm">
          {connected ? (
            <span className="text-mint-ink">Connected. Proxy ready.</span>
          ) : conn ? (
            <span className="text-muted">Waiting for the stack… {detail}</span>
          ) : null}
        </p>
      </Step>

      <Step n={3} title="Choose your AI apps" done={!!results?.some((r) => r.ok)}>
        {!connected ? (
          <p className="text-sm text-muted">Available once the stack is ready.</p>
        ) : !apps ? (
          <button onClick={discover} disabled={busy} className="btn btn-main">
            {busy ? "Looking…" : "Find AI apps"}
          </button>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-muted">
              Found {apps.filter((a) => a.recommended).length} likely AI apps among {apps.length} Lambda functions and ECS services. Ticked ones get one setting
              changed: their AI address now goes through our proxy. ECS services replace their containers gradually.
            </p>
            <ul className="divide-y divide-line">
              {apps.map((a) => (
                <li key={a.name} className="flex items-start gap-3 py-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    disabled={a.connected}
                    checked={a.connected || ticked.has(a.name)}
                    onChange={(e) => {
                      const next = new Set(ticked);
                      if (e.target.checked) next.add(a.name);
                      else next.delete(a.name);
                      setTicked(next);
                    }}
                  />
                  <div className="flex-1">
                    <div>
                      {a.title} <span className="font-normal text-muted">· {a.kind} · {a.language}</span>
                    </div>
                    <div className="text-xs text-muted">{a.clues.join(" · ")}</div>
                  </div>
                  {a.connected && (
                    <span className="flex items-center gap-2">
                      <Tag tone="mint">Connected</Tag>
                      <button onClick={() => disconnect(a.name)} className="text-xs underline">
                        Disconnect
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <button
              onClick={connectApps}
              disabled={busy || ticked.size === 0}
              className="btn btn-main"
            >
              Connect {ticked.size} app{ticked.size === 1 ? "" : "s"}
            </button>
            {results && (
              <ul className="text-xs">
                {results.map((r) => (
                  <li key={r.function} className={r.ok ? "text-mint-ink" : "text-red-ink"}>
                    {r.function}: {r.ok ? "connected" : r.error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Step>

      <Step n={4} title="First AI call" done={!!firstCall}>
        {firstCall ? (
          <p className="text-sm">
            Saw the first AI call from <b>{firstCall}</b>.{" "}
            <Link href="/" className="underline">
              See your costs →
            </Link>
          </p>
        ) : results?.some((r) => r.ok) ? (
          <p className="text-sm text-muted">Waiting for the first AI call… use your app as usual.</p>
        ) : (
          <p className="text-sm text-muted">After connecting, costs appear here within seconds of the first AI call.</p>
        )}
      </Step>
      <WatchedApps refresh={changes} />
      </div>
      )}
    </Page>
  );
}
