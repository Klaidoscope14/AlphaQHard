import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.control}/v1/decisions/resolve`, { admin: true, timeoutMs: 25_000 });
