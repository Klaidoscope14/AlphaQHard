import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.ai}/v1/detection/settings`);
export const PUT = relay("PUT", `${SERVICES.ai}/v1/detection/settings`, { admin: true });
