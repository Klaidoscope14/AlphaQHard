import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.notify}/v1/alerts?limit=30`);
