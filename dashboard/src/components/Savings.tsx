"use client";

// What the owner's choices saved this month, counted from real calls.

import { Section, Stat } from "@/components/ui";
import { usePoll } from "@/lib/poll";
import { usd } from "@/lib/types";

type Saved = { saved_usd: number; switched_calls: number; loop_calls_refused: number };

export default function Savings() {
  const [data] = usePoll<{ total: Saved; apps: Record<string, Saved> }>("/api/costs/savings", 30_000);
  const t = data?.total;
  if (!t || (t.switched_calls === 0 && t.loop_calls_refused === 0)) return null;
  const less = t.saved_usd >= 0;
  return (
    <Section
      label="Saved this month"
      intro="The same tokens at the old model's price, minus what you paid. Another model may use more or fewer tokens, so test before you switch. Stopped agents are counted in calls only, because nobody knows how long they would have gone on."
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={less ? "Saved by switching models" : "Extra cost of switching"} value={usd(Math.abs(t.saved_usd))} />
        <Stat label="Calls on the new model" value={t.switched_calls.toLocaleString()} />
        <Stat label="Stuck-agent calls refused" value={t.loop_calls_refused.toLocaleString()} />
      </div>
    </Section>
  );
}
