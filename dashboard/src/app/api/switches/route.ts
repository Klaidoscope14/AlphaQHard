import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.limit}/v1/switches`);
