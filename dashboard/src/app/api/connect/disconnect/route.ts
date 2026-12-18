import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.account}/v1/disconnect/apps`, { admin: true, timeoutMs: 60_000 });
