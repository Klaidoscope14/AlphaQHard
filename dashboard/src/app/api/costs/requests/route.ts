import { SERVICES, relay } from "@/lib/backend";

// Raw request rows for the Requests log and app pages (oldest first).
// The page always sends the range; the cost service caps the limit at 20,000.
export const GET = relay("GET", `${SERVICES.cost}/v1/requests`, { query: ["from_ms", "to_ms", "limit", "newest"], timeoutMs: 20_000 });
