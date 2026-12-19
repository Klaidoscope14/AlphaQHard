"use client";

// Connect wizard: AWS account ID -> one-click stack -> tick AI apps -> first cost.

import { every } from "@/lib/live";
import Link from "next/link";
import { Check, ExternalLink, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import Kubernetes, { type Cluster } from "@/components/Kubernetes";
import { useAdmin, useMe } from "@/components/Me";
import WatchedApps from "@/components/WatchedApps";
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
  kind: string; // Lambda or ECS
  runtime: string;
  language: string;
  score: number;
  clues: string[];
  recommended: boolean;
  connected: boolean;
  // On Kubernetes the owner adds the setting themselves.
  manual?: boolean;
  cluster?: string;
  setting?: string;
  value?: string;
};
type Result = { function: string; ok: boolean; error?: string };

/** The name an app has in costs, from the id we use when connecting. */
function inCosts(id: string): string {
  const eks = /^eks:[^/]+\/([^/]+)\/[^/]+\/(.+)$/.exec(id);
  return eks ? `${eks[2]}.${eks[1]}` : id.replace(/^ecs:.*\//, "");
}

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
  const [provider, setProvider] = useState("hive");
  const [upstream, setUpstream] = useState("");
  const [changes, setChanges] = useState(0);
  const admin = useAdmin();
  const me = useMe();
  const [link, setLink] = useState<string | null>(null);
  const [conn, setConn] = useState<Connection | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [apps, setApps] = useState<Candidate[] | null>(null);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [note, setNote] = useState("");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Result[] | null>(null);
  const [firstCall, setFirstCall] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connectedAt = useRef<number | null>(null);
  const [allowGpu, setAllowGpu] = useState(false);
  const [statusFailed, setStatusFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [touched, setTouched] = useState(false);
  const [waitedLong, setWaitedLong] = useState(false);

  const checkStatus = useCallback(async () => {
    try {
      const r = await fetch("/api/connect/status", { cache: "no-store" });
      const b = await r.json();
      setStatusFailed(!r.ok);
      if (b.connection) {
        setConn(b.connection);
        setAccount((a) => a || b.connection.account_id);
      }
      setDetail(b.detail ?? (b.stack_status ? `Stack: ${b.stack_status}` : null));
    } catch {
      setStatusFailed(true); // keep polling
    } finally {
      setLoaded(true);
    }
  }, []);

  // Poll while waiting for the customer's stack.
  useEffect(() => {
    if (conn?.status !== "connected") return every(5000, checkStatus);
    const once = setTimeout(checkStatus, 0);
    return () => clearTimeout(once);
  }, [checkStatus, conn?.status]);

  // After connecting apps, wait for their first AI call to show up.
  useEffect(() => {
    if (!results?.some((r) => r.ok)) return;
    const names = new Set(results.filter((r) => r.ok).map((r) => inCosts(r.function)));
    const long = setTimeout(() => setWaitedLong(true), 45_000);
    const end = every(3000, async () => {
      const c = await fetch("/api/costs", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      const hit = c?.recent?.find((x: { app: string; ts_ms: number }) => names.has(x.app) && x.ts_ms >= (connectedAt.current ?? 0));
      if (hit) {
        setFirstCall(hit.app);
        end();
      }
    });
    return () => {
      end();
      clearTimeout(long);
    };
  }, [results]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!/^\d{12}$/.test(account.trim()) || (provider === "other" && !validUpstream)) return;
    setBusy(true);
    setError(null);
    try {
      const b = await postJSON("/api/connect/start", { account_id: account.trim(), provider, upstream: provider === "other" ? upstream.trim() : "", allow_gpu: allowGpu });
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
      const b = await fetch("/api/connect/discover", { cache: "no-store" }).then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        return j;
      });
      setApps(b.functions);
      setClusters(b.clusters ?? []);
      setNote(b.note ?? "");
      setTicked(new Set((b.functions as Candidate[]).filter((f) => f.recommended && !f.connected && !f.manual).map((f) => f.name)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not look for apps");
    } finally {
      setBusy(false);
    }
  }

  async function connectApps(names = [...ticked]) {
    setBusy(true);
    setError(null);
    try {
      connectedAt.current = Date.now();
      const b = await postJSON("/api/connect/apps", { functions: names });
      setResults(b.results);
      setChanges((n) => n + 1);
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
      await postJSON("/api/connect/disconnect", { functions: [name] });
      setChanges((n) => n + 1);
    } catch (err) {
      setUndoError(`${name} was not disconnected: ${err instanceof Error ? err.message : "request failed"}. It still points at the proxy.`);
    }
    discover();
  }
  const stillProxied = (apps ?? []).filter((a) => a.connected && !a.manual).map((a) => a.name);
  const ours = (apps ?? []).filter((a) => !a.manual); // the ones we can connect

  const connected = conn?.status === "connected";
  const appsDone = !!results?.some((r) => r.ok) || !!apps?.some((a) => a.connected);
  const current = !conn ? 1 : !connected ? 2 : !appsDone ? 3 : firstCall ? 0 : 4;
  const validId = /^\d{12}$/.test(account.trim());
  const idError = touched && !validId ? "Enter all 12 digits of the AWS account ID." : null;
  const validUpstream = /^https:\/\/\S+$/.test(upstream.trim());
  const upstreamError = touched && provider === "other" && !validUpstream ? "Enter the provider's https address, like https://api.example.com/v1." : null;
  const field = "h-11 rounded-md border border-border-input bg-transparent px-3";
  const primary =
    "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50";

  if (me && !admin) {
    return (
      <main className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6">
        <h1 className="page-title">Connect your AWS account</h1>
        <p className="panel p-5 text-sm">
          {me.demo
            ? "This is the demo, so nothing can be connected here. Sign up to connect your own AWS account."
            : "Only admins can connect AWS accounts and apps. Ask an admin on your team."}
        </p>
      </main>
    );
  }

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
        <h1 className="page-title">Connect your AWS account</h1>
        <p className="text-base">See and control what your AI apps spend, in about 2 minutes, without changing their code.</p>
        <div className="panel p-4 text-sm">
          <p className="mb-2 flex items-center gap-2 font-medium">
            <ShieldCheck aria-hidden className="size-4 text-success" /> What this changes in production
          </p>
          <ul className="list-disc space-y-1 pl-5 text-muted">
            <li>
              Each app you tick gets one setting changed: its AI address points at a proxy in <b>your</b> account. ECS services replace their
              containers gradually, as in any deploy.
            </li>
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
            <summary className="cursor-pointer text-foreground">Limits, outages, and exactly what the stack creates and may do</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>If our budget service can&apos;t be reached, the proxy keeps the last rules it had (or lets every call through). Your app keeps working.</li>
              <li>When a budget runs out, new calls wait up to 5 minutes for an admin&apos;s answer. At most 5 wait for one app (you can change this in the stack); more get the same error at once. Calls you stop get an HTTP 429 error with code <code className="font-mono text-foreground">aq_budget_reached</code>.</li>
              <li>
                <b>A proxy</b>: one Lambda function (<code className="font-mono">aq-proxy-&lt;tenant&gt;</code>, 256 MB, arm64) with its own log group.
              </li>
              <li>
                <b>A role our platform can borrow</b> (<code className="font-mono">aq-connector-&lt;tenant&gt;</code>), only with your external ID, for at
                most 1 hour. It may:
                <ul className="mt-1 list-[circle] space-y-1 pl-5">
                  <li>
                    find AI apps: <code className="font-mono">lambda:ListFunctions</code>, <code className="font-mono">GetFunctionConfiguration</code>,{" "}
                    <code className="font-mono">ListAliases</code>, <code className="font-mono">ListVersionsByFunction</code>;{" "}
                    <code className="font-mono">ecs:ListClusters</code>, <code className="font-mono">ListServices</code>,{" "}
                    <code className="font-mono">DescribeServices</code>, <code className="font-mono">DescribeTaskDefinition</code>,{" "}
                    <code className="font-mono">ListTaskDefinitions</code>; <code className="font-mono">iam:ListAttachedRolePolicies</code>,{" "}
                    <code className="font-mono">ListRolePolicies</code>, <code className="font-mono">GetRolePolicy</code>
                  </li>
                  <li>
                    see which Kubernetes clusters you have: <code className="font-mono">eks:ListClusters</code>,{" "}
                    <code className="font-mono">DescribeCluster</code>, <code className="font-mono">ListAssociatedAccessPolicies</code>. It can look
                    inside one only after you let it in there
                  </li>
                  <li>
                    point an app you tick at the proxy (and back): <code className="font-mono">lambda:UpdateFunctionConfiguration</code>,{" "}
                    <code className="font-mono">PublishVersion</code>, <code className="font-mono">UpdateAlias</code>;{" "}
                    <code className="font-mono">ecs:RegisterTaskDefinition</code>, <code className="font-mono">TagResource</code>,{" "}
                    <code className="font-mono">UpdateService</code>; <code className="font-mono">iam:PassRole</code> to ECS tasks only
                  </li>
                  <li>
                    read this stack only: <code className="font-mono">cloudformation:DescribeStacks</code>
                  </li>
                  <li>
                    read your GPU limits: <code className="font-mono">servicequotas:GetServiceQuota</code>
                  </li>
                  <li>
                    only if you tick the GPU option: start one <code className="font-mono">g4dn.xlarge</code> from Amazon&apos;s own images, without a
                    public address, and end it. It cannot end servers it did not start.
                  </li>
                </ul>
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

      {statusFailed && !conn && (
        <p role="status" className="text-sm text-critical">
          We could not check whether an AWS account is already connected. Trying again every few seconds; please wait before you start.
        </p>
      )}

      <Step n={1} title="Your AWS account" done={!!conn} current={current === 1}>
        {conn ? (
          <p className="text-sm">
            Account <span className="font-mono">{conn.account_id}</span> in {conn.region}.
            {conn.provider && conn.provider !== "hive" && (
              <>
                {" "}
                Add your models&apos; prices on the{" "}
                <Link href="/settings" className="font-medium text-primary underline">
                  Settings page
                </Link>{" "}
                so their costs can be counted.
              </>
            )}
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
              AI provider your apps call
              <select className={field} value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="hive">Hive</option>
                <option value="openai">OpenAI</option>
                <option value="other">Another (OpenAI-compatible)</option>
              </select>
            </label>
            {provider === "other" && (
              <label className="flex flex-col gap-1">
                Its address
                <input
                  className={`${field} ${upstreamError ? "border-critical" : ""}`}
                  type="url"
                  value={upstream}
                  onChange={(e) => setUpstream(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  aria-invalid={!!upstreamError}
                  aria-describedby="upstream-help"
                />
                <span id="upstream-help" className={`text-xs ${upstreamError ? "text-critical" : "text-muted"}`}>
                  {upstreamError ?? "The base address your apps use today."}
                </span>
              </label>
            )}
            <button
              disabled={busy || statusFailed}
              onClick={() => setTouched(true)}
              className={`${primary} mt-5`}
              aria-disabled={!validId}
            >
              {busy ? "Starting…" : "Continue"}
            </button>
            <label className="flex w-full items-start gap-3">
              <input type="checkbox" className="mt-1 size-4 accent-primary" checked={allowGpu} onChange={(e) => setAllowGpu(e.target.checked)} />
              <span>
                Also let admins launch one small GPU server from the Optimise page
                <span className="block text-xs text-muted">
                  Optional. AWS charges you about $0.60 an hour while it runs. It deletes itself after 3 hours at most.
                </span>
              </span>
            </label>
          </form>
        )}
      </Step>

      <Step n={2} title="Create our stack in your account" done={connected} current={current === 2}>
        {connected ? (
          <p className="text-sm">
            Stack ready. Proxy running in {conn?.region}.
          </p>
        ) : link ? (
          <div className="space-y-3 text-sm">
            <p className="text-muted">The stack creates two things, both removed by deleting the stack:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>the proxy (an AWS Lambda function with a function URL)</li>
              <li>
                a role our platform can assume, only with your stack&apos;s secret ID, to read Lambda and ECS settings and change the AI address of
                apps you tick
              </li>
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
              Found {ours.filter((a) => a.recommended).length} likely AI apps among {ours.length} Lambda functions and ECS services. Ticked ones get
              their AI address pointed at the proxy.
            </p>
            <ul className="divide-y divide-border">
              {ours.map((a) => (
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
                      {a.title || a.name} <span className="font-normal text-muted">· {a.kind || "Lambda"} · {a.language}</span>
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
                point at the proxy ({stillProxied.map((n) => apps?.find((a) => a.name === n)?.title || n).join(", ")}).
              </p>
            )}
            <button onClick={() => connectApps()} disabled={busy || ticked.size === 0} className={primary}>
              Connect {ticked.size} app{ticked.size === 1 ? "" : "s"}
            </button>
            {results && (
              <ul className="text-xs">
                {results.map((r) => (
                  <li key={r.function} className={r.ok ? "text-success" : "text-critical"}>
                    {inCosts(r.function)}: {r.ok ? "connected" : r.error}
                  </li>
                ))}
              </ul>
            )}
            {note && <p className="text-muted">{note}</p>}
            <Kubernetes
              clusters={clusters}
              apps={apps.filter((a) => a.manual)}
              busy={busy}
              onLook={discover}
              onCheck={(name) => connectApps([name])}
            />
          </div>
        )}
      </Step>

      <Step n={4} title="First AI call" done={!!firstCall} current={current === 4}>
        {firstCall ? (
          <p className="text-sm">
            Saw the first AI call from <b>{firstCall}</b>.{" "}
            <Link href="/overview" className="font-medium text-primary underline">
              See your costs
            </Link>
          </p>
        ) : appsDone ? (
          <div className="space-y-2 text-sm">
            <p className="text-muted">Waiting for the first AI call. Use a connected app as usual; costs show up within seconds.</p>
            {waitedLong && <p className="text-muted">Nothing yet. An app that isn&apos;t used right now won&apos;t send a call until someone uses it.</p>}
            <Link href="/overview" className="inline-block font-medium text-primary underline">
              Go to Overview now
            </Link>
          </div>
        ) : (
          <p className="text-sm text-muted">After step 3.</p>
        )}
      </Step>

      <WatchedApps refresh={changes} />
    </main>
  );
}
