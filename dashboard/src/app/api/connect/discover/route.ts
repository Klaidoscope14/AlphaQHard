import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.account}/v1/discover`, { admin: true, timeoutMs: 60_000 });
