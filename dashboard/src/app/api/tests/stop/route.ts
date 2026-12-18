import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.limit}/v1/tests/stop`, { admin: true });
