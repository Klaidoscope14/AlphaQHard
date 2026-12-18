// How much of a budget is spent: the amount fills up to its limit line, as on
// the public home page. The colour only repeats what the status badge says.

import type { AppView } from "@/lib/types";
import { money } from "@/lib/format";

type Props = { label: string; spent: number; limit: number; period: "day" | "month"; mode: AppView["mode"] };

export default function Gauge({ label, spent, limit, period, mode }: Props) {
  const share = limit > 0 ? spent / limit : 0;
  const figure = money(spent);
  return (
    <div
      className="gauge"
      data-mode={mode}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, Math.round(share * 100))}
      aria-valuetext={`${figure} of ${money(limit)}, ${Math.round(share * 100)}%`}
    >
      <p className="gauge-limit">
        <span>
          {Math.round(share * 100)}% of {money(limit)} a {period}
        </span>
      </p>
      <p className="gauge-figure" style={{ "--level": Math.min(share, 1), "--chars": Math.max(figure.length, 5) } as React.CSSProperties}>
        {figure}
      </p>
    </div>
  );
}
