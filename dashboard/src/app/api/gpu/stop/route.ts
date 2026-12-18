import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.account}/v1/gpu/stop`, { admin: true, timeoutMs: 60_000 });
