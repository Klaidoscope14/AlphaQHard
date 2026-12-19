// Which GPU servers to show first. Memory decides how large a model fits, so
// the best value is the most GPU memory for the money.

export type GpuCard = {
  instance_type: string;
  gpus: number; // may be a fraction, e.g. 0.125 = 1/8 of a GPU
  gpu_memory: string;
  vcpus: number;
  memory: string;
  usd_per_hour: number;
  usd_per_month: number;
  quota_group: string;
};
export type GpuLimits = { g_and_vt_vcpus: number; p_vcpus: number };

const RECOMMENDED = 3;

/** GB of GPU memory of the whole server. null when AWS does not say. */
export function memoryGb(c: GpuCard): number | null {
  const gb = Number(/^([\d.]+) GB/.exec(c.gpu_memory)?.[1]);
  // AWS lists p5en with the memory of a single GPU.
  if (!gb) return null;
  return c.instance_type.startsWith("p5en.") ? gb * c.gpus : gb;
}

export const fits = (c: GpuCard, limits: GpuLimits | null) => !!limits && c.vcpus <= (c.quota_group === "P" ? limits.p_vcpus : limits.g_and_vt_vcpus);

/** Can this account start any GPU server on the list? null: no account is connected. */
export function gpuAccess(cards: GpuCard[], limits: GpuLimits | null): boolean | null {
  return limits && cards.some((c) => fits(c, limits));
}

/**
 * Recommended ones first, then by price. Recommended: whole GPUs, the most
 * memory for the money, and only the cheapest server of each memory size.
 * Servers the account can start win over those it cannot, if there are any.
 */
export function rankGpus(cards: GpuCard[], limits: GpuLimits | null): { card: GpuCard; recommended: boolean }[] {
  const byPrice = [...cards].sort((a, b) => a.usd_per_hour - b.usd_per_hour);
  const canStart = byPrice.filter((c) => fits(c, limits));
  const sizes = new Set<number>();
  const best = (canStart.length > 0 ? canStart : byPrice)
    .filter((c) => {
      const gb = memoryGb(c);
      if (c.gpus < 1 || !gb || sizes.has(gb)) return false;
      sizes.add(gb);
      return true;
    })
    .sort((a, b) => memoryGb(b)! / b.usd_per_hour - memoryGb(a)! / a.usd_per_hour)
    .slice(0, RECOMMENDED);
  return [...best.map((card) => ({ card, recommended: true })), ...byPrice.filter((c) => !best.includes(c)).map((card) => ({ card, recommended: false }))];
}

/** Roughly the largest open model it can hold, in billions of parameters, at 4 bits each with a third left for the conversation. */
export function largestModel(c: GpuCard): number | null {
  const gb = memoryGb(c);
  return gb && Math.round(gb / 0.75);
}
