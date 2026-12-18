import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.account}/v1/gpu`, { timeoutMs: 30_000 });
