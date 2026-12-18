import type { NextRequest } from "next/server";
import { cognito } from "@/lib/auth";
import { signedIn } from "@/lib/backend";

export async function GET(request: NextRequest) {
  const session = await signedIn(request);
  if (session instanceof Response) return session;
  return Response.json({
    user: session.user,
    admin: session.roles.includes("admin"), demo: session.demo === true,
    canSignOut: cognito() !== null && !session.demo,
  });
}
