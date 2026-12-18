import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.notify}/v1/channels/test`, { admin: true, timeoutMs: 30_000 });
