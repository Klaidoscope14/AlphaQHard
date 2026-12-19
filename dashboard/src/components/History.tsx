"use client";

// Who changed what, with Undo where putting it back is safe.

import { useAdmin } from "@/components/Me";
import Fold from "@/components/Fold";
import { ErrorText, Unavailable } from "@/components/ui";
import { alertText } from "@/lib/format";
import { ago, useAction, usePoll } from "@/lib/poll";
import { postJSON } from "@/lib/types";

type Change = { id: string; ts_ms: number; user: string; summary: string; before: unknown; undone_by: string | null };

export default function History({ onChange }: { onChange: () => void }) {
  const admin = useAdmin();
  const [data, load, failed] = usePoll<{ changes: Change[] }>("/api/changes", 5000);
  const { busy, error, run } = useAction();
  const changes = data?.changes ?? [];
  const now = changes[0] ? `Latest: ${alertText(changes[0].summary)}, ${ago(changes[0].ts_ms)}` : failed ? "Could not be loaded" : data ? "Nothing changed yet" : "Loading…";
  return (
    <Fold title="Past changes" now={now}>
      {!data && failed && <Unavailable what="Past changes" />}
      {error && <ErrorText>{error}</ErrorText>}
      <ul className="divide-y divide-border text-sm">
        {changes.slice(0, 15).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className={c.undone_by ? "text-muted line-through" : "break-all"}>{alertText(c.summary)}</span>
            <span className="flex items-center gap-3 text-muted">
              {c.user === "timeout" ? "your default answer" : c.user || "unknown"}, {ago(c.ts_ms)}
              {c.undone_by ? (
                <span>undone by {c.undone_by}</span>
              ) : (
                admin &&
                c.before !== null && (
                  <button
                    className="text-ink underline"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Undo this?\n\n${c.summary}`)) return;
                      run(async () => {
                        await postJSON("/api/changes/undo", { id: c.id });
                        await load();
                        onChange();
                      });
                    }}
                  >
                    Undo
                  </button>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
    </Fold>
  );
}
