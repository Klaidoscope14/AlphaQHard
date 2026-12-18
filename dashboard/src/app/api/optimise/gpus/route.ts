import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.optimise}/v1/gpus`, { timeoutMs: 60_000 });
