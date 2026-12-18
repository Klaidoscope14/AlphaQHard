import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.account}/v1/team`, { admin: true });
export const PUT = relay("PUT", `${SERVICES.account}/v1/team`, { admin: true });
export const DELETE = relay("DELETE", `${SERVICES.account}/v1/team`, { admin: true, query: ["email"] });
