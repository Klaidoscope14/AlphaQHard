import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.cost}/v1/switch-result`, { query: ["app", "from", "to", "at_ms", "until_ms"], timeoutMs: 30_000 });
