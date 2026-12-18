import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.limit}/v1/tests`);
export const POST = relay("POST", `${SERVICES.limit}/v1/tests`, { admin: true });
