import type { NextRequest } from "next/server";
import { toCognito } from "@/lib/signin";

export const GET = (request: NextRequest) => toCognito(request, "/oauth2/authorize");
