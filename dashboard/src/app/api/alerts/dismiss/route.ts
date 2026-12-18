import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.notify}/v1/alerts/dismiss`, { admin: true });
