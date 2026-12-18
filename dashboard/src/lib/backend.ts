// Server-side helper: forwards dashboard requests to our services with the
// internal API key, so the key never reaches the browser.

const KEY = process.env.AQ_API_KEY ?? "dev-key";

export const SERVICES = {
  cost: process.env.COST_API_URL ?? "http://127.0.0.1:8082",
  limit: process.env.LIMIT_API_URL ?? "http://127.0.0.1:8083",
  control: process.env.CONTROL_API_URL ?? "http://127.0.0.1:8084",
  notify: process.env.NOTIFY_API_URL ?? "http://127.0.0.1:8085",
  ai: process.env.AI_API_URL ?? "http://127.0.0.1:8086",
  optimise: process.env.OPTIMISE_API_URL ?? "http://127.0.0.1:8087",
  account: process.env.ACCOUNT_API_URL ?? "http://127.0.0.1:8088",
};

export async function forward(url: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<Response> {
  try {
    const res = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "content-type": "application/json", "x-api-key": KEY, ...(init.headers ?? {}) },
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return Response.json({ error: "service unreachable" }, { status: 503 });
  }
}
