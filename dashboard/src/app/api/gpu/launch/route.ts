import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.account}/v1/gpu/launch`, { admin: true, timeoutMs: 120_000 });
