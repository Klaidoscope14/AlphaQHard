import { connection } from "next/server";

export async function GET() {
  await connection(); // answer live, not from the build
  return new Response("ok");
}
