// Download rows as a CSV file (Excel and Sheets open it directly).

type Cell = string | number | boolean | null | undefined;

function cell(v: Cell): string {
  if (v === null || v === undefined) return "";
  // Names come from customers' apps. Spreadsheets run text that starts like a
  // formula, so a quote mark in front keeps it plain text. Numbers stay numbers.
  const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * The first line is always the header, so spreadsheets and scripts pick it up.
 * Put export scope (time range, filters, truncation) in columns, not prose.
 */
export function downloadCsv(filename: string, header: string[], rows: Cell[][]) {
  const lines = [header.map(cell).join(","), ...rows.map((r) => r.map(cell).join(","))];
  const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** "N thing" / "N things". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}
