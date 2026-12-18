import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.account}/v1/connect/start`, { admin: true });
