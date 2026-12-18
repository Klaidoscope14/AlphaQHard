import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.cost}/v1/test-result`, { query: ["test", "from_ms", "to_ms"] });
