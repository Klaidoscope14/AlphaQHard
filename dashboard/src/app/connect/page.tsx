"use client";

// Connect wizard: AWS account ID -> one-click stack -> tick AI apps -> first cost.

import Link from "next/link";
import { Check, ExternalLink, ShieldCheck } from "lucide-react";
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

function Step({ n, title, done, current, children }: { n: number; title: string; done: boolean; current: boolean; children: React.ReactNode }) {
  return (
    <section
      aria-current={current ? "step" : undefined}
      className={`rounded-xl border bg-surface p-5 ${current ? "border-primary" : "border-border"}`}
    >
      <h2 className="mb-3 flex items-center gap-3 font-medium">
        <span
          className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
            done ? "bg-success-subtle text-success" : current ? "bg-primary text-primary-foreground" : "bg-surface-muted text-muted"
          }`}
        >
          {done ? <Check aria-hidden className="size-4" /> : n}
        </span>
        <span className="flex-1">{title}</span>
        <span className={`text-xs font-normal ${done ? "text-success" : current ? "text-primary" : "text-muted"}`}>
          {done ? "Done" : current ? "Now" : "Later"}
        </span>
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
  const [loaded, setLoaded] = useState(false);
  const [touched, setTouched] = useState(false);
  const [waitedLong, setWaitedLong] = useState(false);

  const checkStatus = useCallback(async () => {
    try {
      const r = await fetch(`/api/connect/status?tenant=${TENANT}`, { cache: "no-store" });
      const b = await r.json();
      if (b.connection) {
        setConn(b.connection);
        setAccount((a) => a || b.connection.account_id);
        setRegion(b.connection.region);
      }
      setDetail(b.detail ?? (b.stack_status ? `Stack: ${b.stack_status}` : null));
    } catch {
      /* keep polling */
    } finally {
      setLoaded(true);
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
    const long = setTimeout(() => setWaitedLong(true), 45_000);
    const id = setInterval(async () => {
      const c = await fetch(`/api/costs?tenant=${TENANT}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      const hit = c?.recent?.find((x: { app: string; ts_ms: number }) => names.has(x.app) && x.ts_ms >= (connectedAt.current ?? 0));
      if (hit) {
        setFirstCall(hit.app);
        clearInterval(id);
      }
    }, 3000);
    return () => {
      clearInterval(id);
      clearTimeout(long);
    };
  }, [results]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!/^\d{12}$/.test(account.trim())) return;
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

  const [confirming, setConfirming] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);

  async function disconnect(name: string) {
    setConfirming(null);
    setUndoError(null);
    try {
      await postJSON("/api/connect/disconnect", { tenant: TENANT, functions: [name] });
    } catch (err) {
      setUndoError(`${name} was not disconnected: ${err instanceof Error ? err.message : "request failed"}. It still points at the proxy.`);
    }
    discover();
  }
  const stillProxied = (apps ?? []).filter((a) => a.connected).map((a) => a.name);

  const connected = conn?.status === "connected";
  const appsDone = !!results?.some((r) => r.ok) || !!apps?.some((a) => a.connected);
  const current = !conn ? 1 : !connected ? 2 : !appsDone ? 3 : firstCall ? 0 : 4;
  const validId = /^\d{12}$/.test(account.trim());
  const idError = touched && !validId ? "Enter all 12 digits of the AWS account ID." : null;
  const field = "h-11 rounded-md border border-border-input bg-transparent px-3";
  const primary =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50";

  if (!loaded) {
    return (
      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6" aria-busy="true">
        <div className="h-16 animate-pulse rounded-xl bg-surface-muted" />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-xl bg-surface-muted" />
        ))}
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Connect your AWS account</h1>
        <p className="text-base">See and control what your AI apps spend, in about 2 minutes, without changing their code.</p>
        <div className="rounded-xl border border-border bg-surface p-4 text-sm">
          <p className="mb-2 flex items-center gap-2 font-medium">
            <ShieldCheck aria-hidden className="size-4 text-success" /> What this changes in production
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted">
            <li>Each app you tick gets one setting changed: its AI address points at a proxy in <b>your</b> account.</li>
            <li>If our budget service can&apos;t be reached, the proxy keeps the last rules it had (or lets every call through). Your app keeps working.</li>
            <li>When a budget runs out, new calls wait up to 5 minutes for your answer. Calls you stop get an HTTP 429 error with code <code className="font-mono text-foreground">aq_budget_reached</code>.</li>
            <li>
              The proxy is in the path of each connected app&apos;s AI calls: if the proxy itself fails, those calls fail. Disconnect points an
              app straight back at its provider.
            </li>
            <li>
              <b>To undo, in this order:</b> disconnect each app here (its original AI address is restored), check that its AI calls work
              directly, then delete the stack in AWS. Deleting the stack first leaves apps pointing at a proxy that no longer exists.
            </li>
          </ul>
          <details className="mt-2 text-muted">
            <summary className="cursor-pointer text-foreground">Exactly what the stack creates and may do</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>
                <b>A proxy</b>: one Lambda function (<code className="font-mono">aq-proxy-&lt;tenant&gt;</code>, 256 MB, arm64) with its own log group.
              </li>
              <li>
                <b>A role our platform can borrow</b> (<code className="font-mono">aq-connector-&lt;tenant&gt;</code>), only with your external ID, for at
                most 1 hour. It may:
                <ul className="mt-1 list-[circle] space-y-1 pl-5">
                  <li>
                    find AI apps: <code className="font-mono">lambda:ListFunctions</code>, <code className="font-mono">lambda:GetFunctionConfiguration</code>,{" "}
                    <code className="font-mono">iam:ListAttachedRolePolicies</code>, <code className="font-mono">iam:ListRolePolicies</code>,{" "}
                    <code className="font-mono">iam:GetRolePolicy</code>
                  </li>
                  <li>
                    point an app you tick at the proxy: <code className="font-mono">lambda:UpdateFunctionConfiguration</code>
                  </li>
                  <li>
                    read this stack only: <code className="font-mono">cloudformation:DescribeStacks</code>
                  </li>
                  <li>
                    price GPU advice: <code className="font-mono">servicequotas:GetServiceQuota</code>, <code className="font-mono">pricing:GetProducts</code>
                  </li>
                </ul>
              </li>
              <li>
                <b>A private S3 bucket</b> for sample requests: encrypted, public access blocked, HTTPS only, objects deleted after 30 days.
              </li>
            </ul>
          </details>
        </div>
        {error && (
          <p role="alert" className="text-sm text-critical">
            {error}
          </p>
        )}
      </header>

      <Step n={1} title="Your AWS account" done={!!conn} current={current === 1}>
        {conn ? (
          <p className="text-sm">
            Account <span className="font-mono">{conn.account_id}</span> in {conn.region}.
          </p>
        ) : (
          <form onSubmit={start} noValidate className="flex flex-wrap items-start gap-3 text-sm">
            <label className="flex flex-col gap-1">
              Account ID (12 digits)
              <input
                className={`${field} ${idError ? "border-critical" : ""}`}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                onBlur={() => setTouched(true)}
                placeholder="123456789012"
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={!!idError}
                aria-describedby="acct-help"
              />
              <span id="acct-help" className={`text-xs ${idError ? "text-critical" : "text-muted"}`}>
                {idError ?? "Top right of the AWS console, under your name."}
              </span>
            </label>
            <label className="flex flex-col gap-1">
              Region
              <select className={field} value={region} onChange={(e) => setRegion(e.target.value)}>
                <option value="ap-south-1">Asia Pacific (Mumbai)</option>
                <option value="us-east-1">US East (N. Virginia)</option>
                <option value="eu-west-1">Europe (Ireland)</option>
              </select>
            </label>
            <button
              disabled={busy}
              onClick={() => setTouched(true)}
              className={`${primary} mt-5`}
              aria-disabled={!validId}
            >
              {busy ? "Starting…" : "Continue"}
            </button>
          </form>
        )}
      </Step>

      <Step n={2} title="Create our stack in your account" done={connected} current={current === 2}>
        {connected ? (
          <p className="text-sm">
            Stack ready. Proxy running in {conn?.region}
            {conn?.proxy_base_url && (
              <>
                {" "}
                at <span className="break-all font-mono text-xs">{conn.proxy_base_url}</span>
              </>
            )}
            .
          </p>
        ) : link ? (
          <div className="space-y-3 text-sm">
            <p className="text-muted">The stack creates three things, all removable by deleting the stack:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>the proxy (an AWS Lambda function with a function URL)</li>
              <li>a role our platform can assume, only with your stack&apos;s secret ID, to read Lambda settings and change the AI address of apps you tick</li>
              <li>a small S3 bucket for the proxy&apos;s files</li>
            </ul>
            <a href={link} target="_blank" rel="noreferrer" className={primary}>
              Open in AWS Console <ExternalLink aria-hidden className="size-4" />
            </a>
            <p className="text-muted">
              Press <b>Create stack</b> there. It usually takes 1–2 minutes. {detail && <span>({detail})</span>} This page updates by itself.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted">After step 1.</p>
        )}
      </Step>

      <Step n={3} title="Choose your AI apps" done={appsDone} current={current === 3}>
        {!connected ? (
          <p className="text-sm text-muted">After the stack is ready.</p>
        ) : !apps ? (
          <button onClick={discover} disabled={busy} className={primary}>
            {busy ? "Looking…" : "Find AI apps"}
          </button>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-muted">
              Found {apps.filter((a) => a.recommended).length} likely AI apps among {apps.length} Lambda functions. Ticked ones get their AI address
              pointed at the proxy.
            </p>
            <ul className="divide-y divide-border">
              {apps.map((a) => (
                <li key={a.name} className="flex flex-wrap items-start gap-3 py-3">
                  <input
                    id={`fn-${a.name}`}
                    type="checkbox"
                    className="mt-0.5 size-5 accent-[var(--primary)]"
                    disabled={a.connected}
                    checked={a.connected || ticked.has(a.name)}
                    onChange={(e) => {
                      const next = new Set(ticked);
                      if (e.target.checked) next.add(a.name);
                      else next.delete(a.name);
                      setTicked(next);
                    }}
                  />
                  <label htmlFor={`fn-${a.name}`} className="min-w-0 flex-1 cursor-pointer">
                    <span className="block font-medium">
                      {a.name} <span className="font-normal text-muted">· Lambda · {a.language}</span>
                    </span>
                    <span className="block text-xs text-muted">
                      {a.clues.length ? a.clues.join(" · ") : "Not ticked: no AI library or AI key found in its settings."}
                    </span>
                  </label>
                  {a.connected && (
                    <span className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-success-subtle px-2 py-0.5 text-xs font-medium text-success">
                        <Check aria-hidden className="size-3.5" /> Connected
                      </span>
                      {confirming === a.name ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <span>Point it back at its own AI address?</span>
                          <button
                            onClick={() => disconnect(a.name)}
                            className="min-h-10 rounded-md bg-destructive px-3 font-medium text-primary-foreground hover:bg-destructive-hover"
                          >
                            Disconnect
                          </button>
                          <button onClick={() => setConfirming(null)} className="min-h-10 rounded-md px-3 hover:bg-surface-muted">
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <button onClick={() => setConfirming(a.name)} className="min-h-10 px-2 text-xs underline">
                          Disconnect
                        </button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {undoError && (
              <p role="alert" className="text-sm text-critical">
                {undoError}
              </p>
            )}
            {stillProxied.length > 0 && (
              <p className="text-sm text-muted">
                Before deleting the stack, disconnect {stillProxied.length === 1 ? "this app" : `these ${stillProxied.length} apps`}: they still
                point at the proxy ({stillProxied.join(", ")}).
              </p>
            )}
            <button onClick={connectApps} disabled={busy || ticked.size === 0} className={primary}>
              Connect {ticked.size} app{ticked.size === 1 ? "" : "s"}
            </button>
            {results && (
              <ul className="text-xs">
                {results.map((r) => (
                  <li key={r.function} className={r.ok ? "text-success" : "text-critical"}>
                    {r.function}: {r.ok ? "connected" : r.error}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Step>

      <Step n={4} title="First AI call" done={!!firstCall} current={current === 4}>
        {firstCall ? (
          <p className="text-sm">
            Saw the first AI call from <b>{firstCall}</b>.{" "}
            <Link href="/" className="font-medium text-primary underline">
              See your costs
            </Link>
          </p>
        ) : appsDone ? (
          <div className="space-y-2 text-sm">
            <p className="text-muted">Waiting for the first AI call. Use a connected app as usual; costs show up within seconds.</p>
            {waitedLong && <p className="text-muted">Nothing yet. An app that isn&apos;t used right now won&apos;t send a call until someone uses it.</p>}
            <Link href="/" className="inline-block font-medium text-primary underline">
              Go to Overview now
            </Link>
          </div>
        ) : (
          <p className="text-sm text-muted">After step 3.</p>
        )}
      </Step>
    </main>
  );
}
