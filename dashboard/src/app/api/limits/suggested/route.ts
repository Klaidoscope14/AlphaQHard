import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.cost}/v1/suggested-budgets`);
