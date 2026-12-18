// What model switches really saved, from the calls made before and after them.

export type SwitchResult = {
  calls_before: number;
  calls_after: number;
  unmeasured: number;
  avg_before_usd: number;
  avg_after_usd: number;
  spent_usd: number;
  would_have_cost_usd: number;
  saved_usd: number;
  saving_pct: number | null;
  saving_low_pct: number | null;
  saving_high_pct: number | null;
};

/** Enough calls on both sides to call the result confirmed. */
export const confirmed = (r: SwitchResult) => r.saving_low_pct !== null && r.saving_high_pct !== null;

/** Savings from every switch with enough calls. Switches that cost more count against it. */
export function totalSaved(results: SwitchResult[]): number {
  return results.filter(confirmed).reduce((sum, r) => sum + r.saved_usd, 0);
}
