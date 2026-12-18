"use client";

// Who changed what, with Undo where putting it back is safe.

import { useAdmin } from "@/components/Me";
import { ErrorText, Section, Waiting } from "@/components/ui";
import { ago, useAction, usePoll } from "@/lib/poll";
import { postJSON } from "@/lib/types";

type Change = { id: string; ts_ms: number; user: string; summary: string; before: unknown; undone_by: string | null };

export default function History({ onChange }: { onChange: () => void }) {
  const admin = useAdmin();
  const [data, load, failed] = usePoll<{ changes: Change[] }>("/api/changes", 5000);
  const { busy, error, run } = useAction();
  const changes = data?.changes ?? [];
  if (!data && failed) return <Waiting label="Change history" what="The change history" failed />;
  if (changes.length === 0) return null;
  return (
    <Section label="Change history">
      {error && <ErrorText>{error}</ErrorText>}
      <ul className="card divide-y divide-line text-sm">
        {changes.slice(0, 15).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className={c.undone_by ? "text-muted line-through" : "break-all"}>{c.summary}</span>
            <span className="flex items-center gap-3 text-muted">
              {c.user === "timeout" ? "your preset answer" : c.user || "unknown"}, {ago(c.ts_ms)}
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
    </Section>
  );
}
