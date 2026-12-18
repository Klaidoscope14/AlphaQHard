// "Why did cost change?": on AWS this runs the agent on Amazon Bedrock
// AgentCore Runtime; locally it calls the AI service directly.
import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand } from "@aws-sdk/client-bedrock-agentcore";
import type { NextRequest } from "next/server";
import { KEY, SERVICES, bodyFor, relay, signedIn } from "@/lib/backend";

const RUNTIME_ARN = process.env.AGENTCORE_RUNTIME_ARN;
const agentcore = RUNTIME_ARN ? new BedrockAgentCoreClient({ region: process.env.AWS_REGION ?? "ap-south-1" }) : null;
// The agent may make several AI calls, so allow up to 90 s.
const local = relay("POST", `${SERVICES.ai}/v1/explain`, { timeoutMs: 90_000 });

// Visitors get the calculated answer; asking the AI costs money.
async function forDemo(request: NextRequest, tenant: string) {
  const asked = await request.json().catch(() => ({}));
  const minutes = (v: unknown) => (typeof v === "number" ? v : 60);
  const body = { tenant, use_ai: false, current_minutes: minutes(asked?.current_minutes), baseline_minutes: minutes(asked?.baseline_minutes) };
  const res = await fetch(`${SERVICES.ai}/v1/explain`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": KEY },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!res?.ok) return Response.json({ error: "the explanation is unavailable right now" }, { status: 502 });
  return Response.json(await res.json());
}

export async function POST(request: NextRequest) {
  const who = await signedIn(request, false, true);
  if (who instanceof Response) return who;
  if (who.demo) return forDemo(request, who.tenant);
  if (!agentcore || !RUNTIME_ARN) return local(request);
  const body = await bodyFor(request, who);
  if (!body) return Response.json({ error: "bad request" }, { status: 400 });
  try {
    const res = await agentcore.send(
      new InvokeAgentRuntimeCommand({
        agentRuntimeArn: RUNTIME_ARN,
        contentType: "application/json",
        accept: "application/json",
        // Each question is its own session (AgentCore needs at least 33 characters).
        runtimeSessionId: `explain-${crypto.randomUUID()}`,
        payload: new TextEncoder().encode(JSON.stringify(body)),
      }),
      { abortSignal: AbortSignal.timeout(90_000) },
    );
    const text = (await res.response?.transformToString()) ?? "{}";
    return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
  } catch (e) {
    // The CloudWatch alarm on agent failures counts these lines.
    console.error("AGENT_CALL_FAILED", e instanceof Error ? e.name : "unknown");
    return Response.json({ error: "the AI explanation is unavailable right now" }, { status: 502 });
  }
}
