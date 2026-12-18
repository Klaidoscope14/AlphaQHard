import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.control}/v1/decisions`);
