// How much of a budget is spent: the amount, and a bar that fills up to the
// limit. The colour only repeats what the status badge says.

import type { AppView } from "@/lib/types";
import { money } from "@/lib/format";

type Props = { label: string; spent: number; limit: number; period: "day" | "month"; mode: AppView["mode"] };

export default function Gauge({ label, spent, limit, period, mode }: Props) {
  const used = limit > 0 ? Math.round((spent / limit) * 100) : 0;
  return (
    <div className="gauge" data-mode={mode}>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="figure">{money(spent)}</span>
        <span className="text-sm text-muted tabular-nums">
          of {money(limit)} a {period}
        </span>
      </p>
      <div
        className="gauge-bar"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, used)}
        aria-valuetext={`${money(spent)} of ${money(limit)}, ${used}%`}
      >
        <span style={{ width: `${Math.min(used, 100)}%` }} />
      </div>
      <p className="text-sm text-muted tabular-nums">{used}% used</p>
    </div>
  );
}
