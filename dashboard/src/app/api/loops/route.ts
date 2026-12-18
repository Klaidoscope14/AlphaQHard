import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.limit}/v1/loops`);
export const PUT = relay("PUT", `${SERVICES.limit}/v1/loops/settings`, { admin: true });
