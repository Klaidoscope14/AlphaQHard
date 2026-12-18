import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.ai}/v1/conversations`);
