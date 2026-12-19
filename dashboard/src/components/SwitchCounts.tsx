"use client";

// How many calls the owner's choices touched this month. What a switch saved in
// money is in SwitchResults, from real costs before and after it.

import { usePoll } from "@/lib/poll";

type Counts = { switched_calls: number; loop_calls_refused: number };

export default function SwitchCounts() {
  const [data] = usePoll<{ total: Counts }>("/api/costs/switch-counts", 30_000);
  const t = data?.total;
  if (!t || (t.switched_calls === 0 && t.loop_calls_refused === 0)) return null;
  return (
    <p className="mt-4 text-sm text-muted">
      This month, {t.switched_calls.toLocaleString("en-US")} calls went to a model you switched to, and{" "}
      {t.loop_calls_refused.toLocaleString("en-US")} calls from agents repeating themselves were stopped.
    </p>
  );
}
