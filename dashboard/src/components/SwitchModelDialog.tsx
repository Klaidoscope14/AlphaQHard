"use client";

// Switch-model card: from, to, what a cost test measured, Switch / Not now. A model
// nobody tested on this app's calls can only be tried, not switched to. Replaces the browser
// confirm() so the choice can be reviewed on a phone like the hold sheet.
// Open it from anywhere with openSwitch(app, suggestion).

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, FlaskConical, Repeat } from "lucide-react";
import { type Suggestion, canSwitch, postJSON, savingText } from "@/lib/types";
import { modelName } from "@/lib/format";

const EVENT = "aq:switch-model";
type Detail = { app: string; suggestion: Suggestion; onDone?: () => void };

export function openSwitch(detail: Detail) {
  window.dispatchEvent(new CustomEvent<Detail>(EVENT, { detail }));
}

export default function SwitchModelDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const [d, setD] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const open = (e: Event) => {
      setError(null);
      setD((e as CustomEvent<Detail>).detail);
    };
    window.addEventListener(EVENT, open);
    return () => window.removeEventListener(EVENT, open);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (d && !el.open) el.showModal();
    if (!d && el.open) el.close();
  }, [d]);

  async function confirm() {
    if (!d) return;
    setBusy(true);
    setError(null);
    try {
      await postJSON("/api/control/manage", { app: d.app, action: "switch_model", from: d.suggestion.from, to: d.suggestion.to });
      d.onDone?.();
      setD(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not switch");
    } finally {
      setBusy(false);
    }
  }

  const s = d?.suggestion;
  const ready = s ? canSwitch(s) : false;
  const known = s ? savingText(s) : "";

  return (
    <dialog
      ref={ref}
      aria-labelledby="sw-title"
      onCancel={(e) => {
        e.preventDefault();
        setD(null);
      }}
      className="bg-surface text-foreground shadow-overlay backdrop:bg-scrim max-sm:mx-0 max-sm:mt-auto max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-t-2xl sm:m-auto sm:w-full sm:max-w-md sm:rounded-xl"
    >
      {d && s && (
        <div className="flex flex-col gap-4 p-5 sm:p-6">
          <h2 id="sw-title" className="flex items-center gap-2 text-lg font-semibold">
            <Repeat aria-hidden className="size-5 text-primary" /> {ready ? `Switch ${d.app} to another model?` : `Try another model for ${d.app}?`}
          </h2>
          <div className="rounded-lg border border-border p-3 text-sm">
            <p className="text-muted">Now</p>
            <p className="break-all font-medium">{modelName(s.from)}</p>
            <ArrowDown aria-hidden className="my-1 size-4 text-muted" />
            <p className="text-muted">After</p>
            <p className="break-all font-medium">{modelName(s.to)}</p>
          </div>
          <p className="text-sm">{known.charAt(0).toUpperCase() + known.slice(1)}.</p>
          <p className="text-sm text-muted">
            {ready
              ? "Applies to all new calls on the old model straight away, without a deploy. We do not check the answers, so do that yourself. You can undo it on the Control page."
              : "Lower prices do not always mean a lower bill, because models write answers of different lengths. A test copies a few live calls and measures both."}
          </p>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            {ready ? (
              <button
                onClick={confirm}
                disabled={busy}
                className="min-h-11 flex-1 rounded-full bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {busy ? "Switching…" : "Switch model"}
              </button>
            ) : (
              <Link
                href={`/optimise?${new URLSearchParams({ app: d.app, from: s.from, to: s.to })}`}
                onClick={() => setD(null)}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <FlaskConical aria-hidden className="size-4" /> Try it on a few calls
              </Link>
            )}
            <button onClick={() => setD(null)} className="min-h-11 rounded-md border border-border-input px-4 hover:bg-surface-muted">
              Not now
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
