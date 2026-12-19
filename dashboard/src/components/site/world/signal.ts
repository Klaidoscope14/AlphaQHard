// What the counter on the page tells the machine. Kept apart from the 3D code,
// so a page can use it without loading any of that.

export type Meter = { value: number; limit: number; held: boolean; roll: boolean };

let now: Meter = { value: 18.4, limit: 50, held: false, roll: false };
const listeners = new Set<(m: Meter) => void>();

export const meter = {
  get: () => now,
  set(next: Partial<Meter>) {
    now = { roll: true, ...{ value: now.value, limit: now.limit, held: now.held }, ...next };
    listeners.forEach((f) => f(now));
  },
  listen(f: (m: Meter) => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};
