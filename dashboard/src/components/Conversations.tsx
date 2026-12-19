"use client";

// Cost per conversation: one question and every call the agent made for it.

import { Waiting } from "@/components/ui";
import { usePoll } from "@/lib/poll";
import { usd } from "@/lib/types";

type Row = { conversations: number; avg_cost_usd: number; avg_calls: number; max_cost_usd: number; max_calls: number };

export default function Conversations() {
  const [data, , failed] = usePoll<{ apps: Record<string, Row> }>("/api/ai/conversations", 30_000);
  const rows = Object.entries(data?.apps ?? {}).sort((a, b) => b[1].avg_cost_usd - a[1].avg_cost_usd);
  if (!data && failed) return <Waiting label="Cost per conversation, last 24 hours" what="Conversations" failed />;
  if (rows.length === 0) return <p className="text-sm text-muted">{data ? "No finished conversations in the last 24 hours." : "Loading…"}</p>;
  return (
    <>
      <p className="mb-4 max-w-2xl text-sm text-muted">
        What it costs to answer one question, counting every AI call the agent makes for it. Last 24 hours.
      </p>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>App</th>
              <th className="!text-right">Conversations</th>
              <th className="!text-right">Average cost</th>
              <th className="!text-right">Calls each</th>
              <th className="!text-right">Most expensive</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([app, r]) => (
              <tr key={app}>
                <td className="break-all">{app}</td>
                <td className="!text-right">{r.conversations}</td>
                <td className="!text-right">{usd(r.avg_cost_usd)}</td>
                <td className="!text-right">{r.avg_calls.toFixed(1)}</td>
                <td className="!text-right">{usd(r.max_cost_usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
