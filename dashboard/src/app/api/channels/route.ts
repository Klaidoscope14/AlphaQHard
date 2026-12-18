import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.notify}/v1/channels`, { admin: true });
export const PUT = relay("PUT", `${SERVICES.notify}/v1/channels`, { admin: true });
export const DELETE = relay("DELETE", `${SERVICES.notify}/v1/channels`, { admin: true, query: ["kind"] });
