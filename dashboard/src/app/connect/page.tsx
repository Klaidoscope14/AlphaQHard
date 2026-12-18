"use client";

// Connect wizard: AWS account ID -> one-click stack -> tick AI apps -> first cost.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { postJSON } from "@/lib/types";

const TENANT = "dev";

type Connection = {
  account_id: string;
  region: string;
  status: "waiting" | "connected";
  proxy_base_url?: string;
};
type Candidate = {
  name: string;
  runtime: string;
  language: string;
  score: number;
  clues: string[];
  recommended: boolean;
  connected: boolean;
};
type Result = { function: string; ok: boolean; base_url?: string; error?: string };

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <h2 className="mb-3 flex items-center gap-2 font-medium">
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${
            done ? "bg-emerald-600 text-white" : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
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
  const [region, setRegion] = useState("ap-south-1");
  const [link, setLink] = useState<string | null>(null);
  const [conn, setConn] = useState<Connection | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [apps, setApps] = useState<Candidate[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Result[] | null>(null);
  const [firstCall, setFirstCall] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connectedAt = useRef<number | null>(null);

  const checkStatus = useCallback(async () => {
    try {
      const r = await fetch(`/api/connect/status?tenant=${TENANT}`, { cache: "no-store" });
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
    const names = new Set(results.filter((r) => r.ok).map((r) => r.function));
    const id = setInterval(async () => {
      const c = await fetch(`/api/costs?tenant=${TENANT}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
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
      const b = await postJSON("/api/connect/start", { tenant: TENANT, account_id: account.trim(), region });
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
      const b = await fetch(`/api/connect/discover?tenant=${TENANT}`, { cache: "no-store" }).then(async (r) => {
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
      const b = await postJSON("/api/connect/apps", { tenant: TENANT, functions: [...ticked] });
      setResults(b.results);
      discover();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not connect apps");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(name: string) {
    if (!window.confirm(`Point ${name} back at its own AI address?`)) return;
    await postJSON("/api/connect/disconnect", { tenant: TENANT, functions: [name] }).catch(() => {});
    discover();
  }

  const connected = conn?.status === "connected";
  const field = "rounded border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700";
  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-6 py-8">
      <header>
        <h1 className="text-2xl font-semibold">Connect your AWS account</h1>
        <p className="text-sm text-zinc-500">About two minutes. No code changes, any language.</p>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      </header>

      <Step n={1} title="Your AWS account" done={!!conn}>
        <form onSubmit={start} className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1">
            Account ID (12 digits)
            <input className={field} value={account} onChange={(e) => setAccount(e.target.value)} placeholder="123456789012" inputMode="numeric" />
          </label>
          <label className="flex flex-col gap-1">
            Region
            <select className={field} value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="ap-south-1">Asia Pacific (Mumbai)</option>
              <option value="us-east-1">US East (N. Virginia)</option>
              <option value="eu-west-1">Europe (Ireland)</option>
            </select>
          </label>
          <button disabled={busy || !/^\d{12}$/.test(account.trim())} className="rounded bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            Continue
          </button>
        </form>
        {conn && (
          <p className="mt-2 text-sm text-zinc-500">
            Account {conn.account_id} in {conn.region}.
          </p>
        )}
      </Step>

      <Step n={2} title="Create our stack in your account (one click)" done={connected}>
        {link ? (
          <div className="space-y-2 text-sm">
            <a href={link} target="_blank" rel="noreferrer" className="inline-block rounded bg-amber-500 px-3 py-1.5 font-medium text-black hover:bg-amber-400">
              Open in AWS Console →
            </a>
            <p className="text-zinc-500">
              Press <b>Create stack</b> there. It adds our proxy, a permission role only our platform can use (with your secret ID), and a
              small bucket. You can remove it all by deleting the stack.
            </p>
          </div>
        ) : (
          !connected && <p className="text-sm text-zinc-500">Enter your account ID first.</p>
        )}
        <p className="mt-2 text-sm">
          {connected ? (
            <span className="text-emerald-600">Connected. Proxy ready.</span>
          ) : conn ? (
            <span className="text-zinc-500">Waiting for the stack… {detail}</span>
          ) : null}
        </p>
      </Step>

      <Step n={3} title="Choose your AI apps" done={!!results?.some((r) => r.ok)}>
        {!connected ? (
          <p className="text-sm text-zinc-500">Available once the stack is ready.</p>
        ) : !apps ? (
          <button onClick={discover} disabled={busy} className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            {busy ? "Looking…" : "Find AI apps"}
          </button>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-zinc-500">
              Found {apps.filter((a) => a.recommended).length} likely AI apps among {apps.length} Lambda functions. Ticked ones get one setting
              changed: their AI address now goes through our proxy.
            </p>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-900">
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
                    <div className="font-medium">
                      {a.name} <span className="font-normal text-zinc-500">· Lambda · {a.language}</span>
                    </div>
                    <div className="text-xs text-zinc-500">{a.clues.join(" · ")}</div>
                  </div>
                  {a.connected && (
                    <span className="flex items-center gap-2">
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">Connected</span>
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
              className="rounded bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Connect {ticked.size} app{ticked.size === 1 ? "" : "s"}
            </button>
            {results && (
              <ul className="text-xs">
                {results.map((r) => (
                  <li key={r.function} className={r.ok ? "text-emerald-600" : "text-red-600"}>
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
            ✅ Saw the first AI call from <b>{firstCall}</b>.{" "}
            <Link href="/" className="underline">
              See your costs →
            </Link>
          </p>
        ) : results?.some((r) => r.ok) ? (
          <p className="text-sm text-zinc-500">Waiting for the first AI call… use your app as usual.</p>
        ) : (
          <p className="text-sm text-zinc-500">After connecting, costs appear here within seconds of the first AI call.</p>
        )}
      </Step>
    </main>
  );
}
