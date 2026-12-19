import type { NextRequest } from "next/server";
import { toGoogle } from "@/lib/signin";

export const GET = (request: NextRequest) => toGoogle(request);
