import { SERVICES, relay } from "@/lib/backend";

export const PUT = relay("PUT", `${SERVICES.limit}/v1/budgets`, { admin: true });
export const DELETE = relay("DELETE", `${SERVICES.limit}/v1/budgets`, { admin: true, query: ["app"] });
