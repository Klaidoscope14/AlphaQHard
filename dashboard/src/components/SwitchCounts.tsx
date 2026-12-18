"use client";

// How many calls the owner's choices touched this month. What a switch saved in
// money is in SwitchResults, from real costs before and after it.

import { Section, Stat } from "@/components/ui";
import { usePoll } from "@/lib/poll";

type Counts = { switched_calls: number; loop_calls_refused: number };

export default function SwitchCounts() {
  const [data] = usePoll<{ total: Counts }>("/api/costs/switch-counts", 30_000);
  const t = data?.total;
  if (!t || (t.switched_calls === 0 && t.loop_calls_refused === 0)) return null;
  return (
    <Section
      label="This month, in calls"
      intro="Stopped agents are counted in calls only, because nobody knows how long they would have gone on."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Stat label="Calls on a model you switched to" value={t.switched_calls.toLocaleString("en-US")} />
        <Stat label="Stuck-agent calls refused" value={t.loop_calls_refused.toLocaleString("en-US")} />
      </div>
    </Section>
  );
}
