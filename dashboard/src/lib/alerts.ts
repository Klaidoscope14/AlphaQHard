// Where an alert leads, and what it says in plain words.

import { alertText, clock, money } from "./format.ts";
import type { Alert } from "./types.ts";

/** The page, and the place on it, where this alert can be dealt with. */
export function alertHref(a: Alert): string {
  const app = encodeURIComponent(a.app);
  switch (a.kind) {
    case "spike":
    case "spike_over":
      return whyHref(a);
    case "limit_hold":
      return "/control";
    case "loop":
    case "loop_stopped":
      return "/control#loops";
    case "release_cost":
      return `/apps/${app}#releases`;
    case "cost_test":
      return "/optimise#tests";
    case "gpu":
      return "/optimise#gpu";
    case "drift":
      return "/connect";
    case "unpriced":
      return `/settings?price=${encodeURIComponent(a.extra?.models?.[0] ?? "")}`;
    default:
      return `/apps/${app}`;
  }
}

/** Opens "Why did cost change?" for this app, at the time of the alert. */
export function whyHref(a: Alert): string {
  const q = new URLSearchParams({ why: a.app });
  if (a.kind === "spike") {
    q.set("at", String(a.ts_ms));
    if (a.extra?.current_minutes) q.set("now", String(a.extra.current_minutes));
    if (a.extra?.baseline_minutes) q.set("before", String(a.extra.baseline_minutes));
  }
  return `/overview?${q}#why`;
}

/** Money per hour from money per minute: easier to picture. */
export const perHour = (usdPerMin: number) => `${money(usdPerMin * 60)} an hour`;

/** A spike as a few short facts. Works for older alerts too, whose message was one long paragraph. */
export function spikeFacts(a: Alert): { facts: [string, string][]; reason: string } {
  const x = a.extra ?? {};
  const facts: [string, string][] = [];
  if (x.current_usd_per_min !== undefined) facts.push(["Now", perHour(x.current_usd_per_min)]);
  const usual = x.usual_usd_per_min ?? (x.ratio && x.current_usd_per_min ? x.current_usd_per_min / x.ratio : undefined);
  if (x.current_usd_per_min !== undefined) facts.push(["Usually", usual ? perHour(usual) : "almost nothing"]);
  if (x.change_ms) facts.push(["Since", clock(x.change_ms)]);
  return { facts, reason: x.reason ? alertText(x.reason) : "" };
}
