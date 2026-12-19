"use client";

// Kubernetes clusters on the Connect page. We look and never change anything
// there: the owner lets us in, adds one line to their app, and we check it.

import { Check } from "lucide-react";
import { useState } from "react";

export type Cluster = {
  name: string;
  status: "open" | "closed" | "old_access" | "private" | "not_ready" | "unreachable";
  steps?: string[];
};
export type KubernetesApp = {
  name: string; // eks:<cluster>/<namespace>/<kind>/<name>
  title: string;
  clues: string[];
  recommended: boolean;
  connected: boolean;
  cluster?: string;
  setting?: string;
  value?: string;
};

const WHY: Record<Exclude<Cluster["status"], "open" | "closed">, string> = {
  old_access:
    "This cluster uses the old way of giving access (aws-auth). Switch its authentication mode to “EKS API and ConfigMap” in the AWS console, then look again. AWS does not let you switch back.",
  private: "This cluster can only be reached from inside your network, so we can't look into it yet. You can still add the line to an app yourself.",
  not_ready: "This cluster is not ready yet. Look again in a few minutes.",
  unreachable: "This cluster did not answer. It may allow only certain addresses. Look again, or add the line to an app yourself.",
};

/** The line to add, as it goes into a Deployment. */
export const yamlFor = (a: { setting?: string; value?: string }) => `env:\n  - name: ${a.setting}\n    value: "${a.value}"`;

function Copy({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2">
      <pre className="overflow-x-auto rounded-md bg-surface-muted p-3 font-mono text-xs">{text}</pre>
      <button
        className="min-h-10 text-sm underline underline-offset-4"
        aria-label={`Copy ${what}`}
        onClick={async () => {
          await navigator.clipboard.writeText(text).catch(() => {});
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export default function Kubernetes({
  clusters,
  apps,
  busy,
  onLook,
  onCheck,
}: {
  clusters: Cluster[];
  apps: KubernetesApp[];
  busy: boolean;
  onLook: () => void;
  onCheck: (name: string) => void;
}) {
  if (clusters.length === 0) return null;
  const likely = (c: Cluster) => apps.filter((a) => a.cluster === c.name && (a.recommended || a.connected));
  const others = (c: Cluster) => apps.filter((a) => a.cluster === c.name && !a.recommended && !a.connected);
  const row = (a: KubernetesApp) => (
    <li key={a.name} className="border-t border-border py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium break-all">{a.title}</span>
        {a.connected && (
          <span className="inline-flex items-center gap-1 rounded-full bg-success-subtle px-2 py-0.5 text-xs font-medium text-success">
            <Check aria-hidden className="size-3.5" /> Connected
          </span>
        )}
      </div>
      <p className="text-xs text-muted">
        {a.connected ? "To disconnect it, remove the line from your Deployment file and deploy." : a.clues.join(" · ")}
      </p>
      {!a.connected && (
        <details className="mt-1">
          <summary className="min-h-10 cursor-pointer py-2 underline underline-offset-4">Connect this app</summary>
          <p>
            Add this to the container in your Deployment file and deploy it the way you always do. The address contains a secret, so treat it like a
            password.
          </p>
          <Copy text={yamlFor(a)} what={`the line for ${a.title}`} />
          <button className="btn btn-main" disabled={busy} onClick={() => onCheck(a.name)}>
            {busy ? "Checking…" : "I've added it, check now"}
          </button>
        </details>
      )}
    </li>
  );
  return (
    <section aria-labelledby="k8s-h" className="mt-6 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="k8s-h" className="text-base font-medium">
            On Kubernetes (Amazon EKS)
          </h3>
          <p className="text-muted">We only look here. You add one line to your app yourself.</p>
        </div>
        <button className="btn" disabled={busy} onClick={onLook}>
          {busy ? "Looking…" : "Look again"}
        </button>
      </div>
      {clusters.map((c) => (
        <div key={c.name} className="mt-4 rounded-lg border border-border p-4">
          <h4 className="font-medium break-all">{c.name}</h4>
          {c.status === "closed" && (
            <>
              <p className="mt-1">To let us look, someone who manages this cluster runs these two commands:</p>
              <Copy text={(c.steps ?? []).join("\n")} what={`the commands for ${c.name}`} />
              <p className="text-xs text-muted">
                They give our role Amazon&apos;s view-only access. We can&apos;t change anything or read Secrets. That access also covers ConfigMaps and
                logs; we read only your list of apps and the names of their settings.
              </p>
            </>
          )}
          {c.status !== "closed" && c.status !== "open" && <p className="mt-1 text-muted">{WHY[c.status]}</p>}
          {c.status === "open" && (
            <>
              {likely(c).length === 0 ? (
                <p className="mt-1 text-muted">We can look into this cluster and found no likely AI apps.</p>
              ) : (
                <ul className="mt-2">{likely(c).map(row)}</ul>
              )}
              {others(c).length > 0 && (
                <details>
                  <summary className="min-h-10 cursor-pointer py-2 text-muted">
                    {others(c).length} other {others(c).length === 1 ? "app" : "apps"} without signs of AI
                  </summary>
                  <ul>{others(c).map(row)}</ul>
                </details>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  );
}
