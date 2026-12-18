"use client";

// Switch-model card: from, to, saving, Switch / Not now. Replaces the browser
// confirm() so the choice can be reviewed on a phone like the hold sheet.
// Open it from anywhere with openSwitch(app, suggestion).

import { useEffect, useRef, useState } from "react";
import { ArrowDown, Repeat } from "lucide-react";
import { type Suggestion, postJSON } from "@/lib/types";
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
      await postJSON("/api/control/manage", { tenant: "dev", app: d.app, action: "switch_model", from: d.suggestion.from, to: d.suggestion.to });
      d.onDone?.();
      setD(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not switch");
    } finally {
      setBusy(false);
    }
  }

  const s = d?.suggestion;
  const saving =
    s && s.input_saving_pct !== null && s.output_saving_pct !== null
      ? `About ${s.input_saving_pct}% cheaper on input tokens and ${s.output_saving_pct}% on output tokens.`
      : "Saving unknown: one of the models has no price yet.";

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
            <Repeat aria-hidden className="size-5 text-primary" /> Switch {d.app} to a cheaper model?
          </h2>
          <div className="rounded-lg border border-border p-3 text-sm">
            <p className="text-muted">Now</p>
            <p className="break-all font-medium">{modelName(s.from)}</p>
            <ArrowDown aria-hidden className="my-1 size-4 text-muted" />
            <p className="text-muted">After</p>
            <p className="break-all font-medium">{modelName(s.to)}</p>
          </div>
          <p className="text-sm">{saving}</p>
          <p className="text-sm text-muted">
            Applies to new calls straight away, without a deploy. Answers may differ in quality; you can undo it on the Control page.
          </p>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <button
              onClick={confirm}
              disabled={busy}
              className="min-h-11 flex-1 rounded-md bg-primary px-4 font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              {busy ? "Switching…" : "Switch model"}
            </button>
            <button onClick={() => setD(null)} className="min-h-11 rounded-md border border-border-input px-4 hover:bg-surface-muted">
              Not now
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
