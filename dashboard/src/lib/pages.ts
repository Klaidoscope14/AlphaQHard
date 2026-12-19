// Long lists, one page at a time.

/** The items on a page (1 is the first), and the page itself: a list can get shorter while someone is on its last page. */
export function pageOf<T>(items: T[], page: number, size: number): { page: number; items: T[] } {
  const last = Math.max(1, Math.ceil(items.length / size));
  const at = Math.min(Math.max(1, page), last);
  return { page: at, items: items.slice((at - 1) * size, at * size) };
}

/** Page numbers to show: the first, the last and those around `page`. null is a gap. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  const near = [1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages);
  const out: (number | null)[] = [];
  for (const n of [...new Set(near)].sort((a, b) => a - b)) {
    const before = out.at(-1);
    if (typeof before === "number" && n - before === 2) out.push(n - 1);
    else if (typeof before === "number" && n - before > 2) out.push(null);
    out.push(n);
  }
  return out;
}
