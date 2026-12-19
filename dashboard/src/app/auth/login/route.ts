import type { NextRequest } from "next/server";
import { toSignIn } from "@/lib/signin";

export const GET = (request: NextRequest) => toSignIn(request, false);
