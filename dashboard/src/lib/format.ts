// One money rule and one count rule for the whole dashboard.

/** Money: $1,234 for large, $12.34 normally, 4 significant digits below a cent. */
export function money(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  if (a === 0) return "$0.00";
  if (a >= 1000) return `$${Math.round(v).toLocaleString("en-US")}`;
  if (a >= 0.01) return `$${v.toFixed(2)}`;
  return `$${Number(v.toPrecision(2)).toString()}`;
}

/** Counts: 18,180 below 100k, then 35.5M / 120K. */
export function count(v: number): string {
  if (Math.abs(v) < 100_000) return v.toLocaleString("en-US");
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
}

/** Clock time, 24h: 14:05. */
export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** Short model name: deepseek-ai/deepseek-v4.1-flash-1017 → deepseek-v4.1-flash-1017. */
export function modelName(m: string): string {
  return m.split("/").pop() ?? m;
}

/** "5 min", "90 s", "2 h" from seconds. */
export function duration(s: number): string {
  if (s % 3600 === 0 && s >= 3600) return `${s / 3600} h`;
  if (s % 60 === 0) return `${s / 60} min`;
  return `${s} s`;
}

/**
 * Backend alert text, made readable: "$5.000000" -> "$5.00", "day AI budget" ->
 * "daily AI budget", "(timeout)" -> "(nobody answered in time...)".
 */
export function alertText(msg: string): string {
  return msg
    .replace(/\$(\d+\.\d{3,})/g, (_, n: string) => money(Number(n)))
    .replace(/\bday AI budget\b/g, "daily AI budget")
    .replace(/\bmonth AI budget\b/g, "monthly AI budget")
    .replace("New AI calls are on hold: continue or stop?", "New AI calls are waiting for an answer.")
    // Older alerts: figures that only a statistician would miss.
    .replace(/ \((?:likely|about) [^)]*%[^)]*\)/g, "")
    .replace(/\(timeout\)/g, "(nobody answered in time, so your default applied)")
    .replace(/\(you\)/g, "(by you)");
}

/** "is spending 4.3 times its usual amount". No ratio: it used to spend nothing. */
export function spikeText(ratio: number | null): string {
  return ratio ? `is spending ${ratio.toFixed(1)} times its usual amount` : "has suddenly started spending";
}
