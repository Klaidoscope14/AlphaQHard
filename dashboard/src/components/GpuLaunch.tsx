"use client";

// "Launch for me": one small GPU server in the customer's own AWS account, for
// a few hours at most. Real money, so the price and the most it can cost are on
// the button that starts it, and Stop now is always in sight while it runs.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CircleStop, Play } from "lucide-react";
import { useAdmin, useMe } from "@/components/Me";
import { ErrorText, Notice, Tag, type Tone } from "@/components/ui";
import { useAction, usePoll } from "@/lib/poll";
import { postJSON } from "@/lib/types";

type Server = {
  instance_id?: string;
  type: string;
  region: string;
  status: "starting" | "running" | "stopping" | "ended";
  by: string;
  started_ms: number;
  ends_ms: number;
  ended_ms?: number;
  why?: string;
  usd_per_hour: number;
  gpu?: string;
  note?: string;
};
export type GpuAnswer = {
  server: Server | null;
  cost_usd?: number;
  type: string;
  max_hours: number;
  /** What the connected account itself may run; null until one is connected. */
  limits: { g_and_vt_vcpus: number; p_vcpus: number } | null;
};

const STATUS: Record<Server["status"], [string, Tone]> = {
  starting: ["Starting", "amber"],
  running: ["Running", "mint"],
  stopping: ["Stopping", "amber"],
  ended: ["Ended", "plain"],
};
const usd = (n: number) => `$${n.toFixed(2)}`;

function left(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h > 0 ? `${h}:` : ""}${String(Math.floor((s % 3600) / 60)).padStart(h > 0 ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** The running server, or the last one. */
export function GpuServer() {
  const admin = useAdmin();
  const [data, load] = usePoll<GpuAnswer>("/api/gpu", 5000);
  const { busy, error, run } = useAction();
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    window.addEventListener(CHANGED, load);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      window.removeEventListener(CHANGED, load);
    };
  }, [load]);

  const s = data?.server;
  if (!s || !now) return null;
  const active = s.status !== "ended";
  const cost = (s.usd_per_hour * Math.max(0, (s.ended_ms || now) - s.started_ms)) / 3_600_000;
  const [label, tone] = STATUS[s.status];
  return (
    <section aria-label="Your GPU server" className="card mt-8 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>Your GPU server</h2>
        <Tag tone={tone}>{label}</Tag>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <div>
          <dt className="text-muted">Cost so far, about</dt>
          <dd className="figure">{usd(cost)}</dd>
        </div>
        <div>
          <dt className="text-muted">{active ? "Deletes itself in" : "Ended"}</dt>
          <dd className={active ? "figure" : "mt-1"}>{active ? left(s.ends_ms - now) : (s.why ?? "")}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-muted">What the server reported</dt>
          <dd className="mt-1">
            {s.gpu === "none" ? "It started, but found no GPU." : s.gpu ? s.gpu : active ? "Waiting for it to start (1 to 3 minutes)…" : "It ended before it reported."}
          </dd>
          <dd className="mt-1 text-xs text-muted">
            {s.type} in {s.region}
            {s.instance_id && (
              <>
                , <span className="font-mono">{s.instance_id}</span>
              </>
            )}
            . Started by {s.by}.
          </dd>
        </div>
      </dl>
      {s.note && (
        <div className="mt-4">
          <Notice tone="amber">{s.note}</Notice>
        </div>
      )}
      {error && <ErrorText>{error}</ErrorText>}
      {admin && (s.status === "starting" || s.status === "running") && (
        <button
          className="btn btn-danger mt-4"
          disabled={busy}
          onClick={() =>
            run(async () => {
              // AWS can take half a minute to answer.
              await postJSON("/api/gpu/stop", {});
              await load();
            })
          }
        >
          <CircleStop aria-hidden className="size-4" /> {busy ? "Stopping…" : "Stop now"}
        </button>
      )}
    </section>
  );
}

const CHANGED = "aq:gpu-changed";

/** The button on a GPU card, and the question before it starts anything. */
export function GpuLaunchButton({ type, usdPerHour, fits }: { type: string; usdPerHour: number; fits: boolean }) {
  const admin = useAdmin();
  const me = useMe();
  const ref = useRef<HTMLDialogElement>(null);
  const [data] = usePoll<GpuAnswer>("/api/gpu", 5000);
  const [connect] = usePoll<{ connection: { status: string; account_id: string } | null }>("/api/connect/status", 30_000);
  const [hours, setHours] = useState(1);
  const { busy, error, run } = useAction();
  if (!data || data.type !== type || (!admin && !me?.demo)) return null;

  const account = connect?.connection?.status === "connected" ? connect.connection.account_id : null;
  const running = !!data.server && data.server.status !== "ended";
  if (me?.demo) return <p className="mt-3 text-xs text-muted">With your own account, an admin can launch this one from here.</p>;
  if (!account)
    return (
      <p className="mt-3 text-xs text-muted">
        <Link href="/connect" className="underline">
          Connect your AWS account
        </Link>{" "}
        to launch this one from here.
      </p>
    );

  return (
    <>
      <button className="btn btn-main mt-4" disabled={!fits || running} onClick={() => ref.current?.showModal()}>
        <Play aria-hidden className="size-4" /> Launch for me
      </button>
      {running && <p className="mt-2 text-xs text-muted">One server at a time. Stop the running one first.</p>}
      <dialog
        ref={ref}
        aria-labelledby="gpu-title"
        className="bg-surface text-foreground shadow-overlay backdrop:bg-scrim max-sm:mx-0 max-sm:mt-auto max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-t-2xl sm:m-auto sm:w-full sm:max-w-md sm:rounded-xl"
      >
        <form
          className="flex flex-col gap-4 p-5 text-sm sm:p-6"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await postJSON("/api/gpu/launch", { hours, usd_per_hour: usdPerHour });
              window.dispatchEvent(new Event(CHANGED));
              ref.current?.close();
            });
          }}
        >
          <h2 id="gpu-title">Launch a {type}?</h2>
          <p>
            It starts in your AWS account <span className="font-mono">{account}</span> and AWS charges you <b>${usdPerHour.toFixed(3)} an hour</b>,
            by the second, plus about a cent an hour for its disk.
          </p>
          <fieldset>
            <legend className="mb-2 font-medium">Delete it after</legend>
            <div className="flex gap-2">
              {Array.from({ length: data.max_hours }, (_, i) => i + 1).map((h) => (
                <label
                  key={h}
                  className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-md border px-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring ${
                    h === hours ? "border-primary bg-primary-subtle font-medium" : "border-border-input hover:bg-surface-muted"
                  }`}
                >
                  <input type="radio" name="hours" className="sr-only" checked={h === hours} onChange={() => setHours(h)} />
                  {h} {h === 1 ? "hour" : "hours"}
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-muted">
            It deletes itself then, with everything on it, even if our platform is down. Nobody can reach it from the internet. This starts the
            server and checks its GPU; it does not install a model.
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <button type="submit" disabled={busy} className="btn btn-main min-h-11 flex-1">
              {busy ? "Starting…" : // Its own timer starts after the first boot, so allow two minutes more.
                `Launch, ${usd((hours + 2 / 60) * (usdPerHour + 0.01))} at most`}
            </button>
            <button type="button" className="btn min-h-11" onClick={() => ref.current?.close()}>
              Not now
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
