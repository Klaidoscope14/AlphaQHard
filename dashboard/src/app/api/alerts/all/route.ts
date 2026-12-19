import { SERVICES, relay } from "@/lib/backend";

// For the Alerts page. The banner on the other pages asks often, and needs only the newest few.
export const GET = relay("GET", `${SERVICES.notify}/v1/alerts?limit=100`);
