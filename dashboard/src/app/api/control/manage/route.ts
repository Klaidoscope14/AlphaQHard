import { SERVICES, relay } from "@/lib/backend";

export const POST = relay("POST", `${SERVICES.control}/v1/manage`, { admin: true });
