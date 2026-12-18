// "Why did cost change?": on AWS this runs the agent on Amazon Bedrock
// AgentCore Runtime; locally it calls the AI service directly.
import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand } from "@aws-sdk/client-bedrock-agentcore";
import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

const RUNTIME_ARN = process.env.AGENTCORE_RUNTIME_ARN;
const agentcore = RUNTIME_ARN ? new BedrockAgentCoreClient({ region: process.env.AWS_REGION ?? "ap-south-1" }) : null;

export async function POST(request: NextRequest) {
  const body = await request.text();
  if (!agentcore || !RUNTIME_ARN) {
    // The agent may make several AI calls, so allow up to 90 s.
    return forward(`${SERVICES.ai}/v1/explain`, { method: "POST", body }, 90_000);
  }
  try {
    const res = await agentcore.send(
      new InvokeAgentRuntimeCommand({
        agentRuntimeArn: RUNTIME_ARN,
        contentType: "application/json",
        accept: "application/json",
        // Each question is its own session (AgentCore needs at least 33 characters).
        runtimeSessionId: `explain-${crypto.randomUUID()}`,
        payload: new TextEncoder().encode(body),
      }),
      { abortSignal: AbortSignal.timeout(90_000) },
    );
    const text = (await res.response?.transformToString()) ?? "{}";
    return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
  } catch (e) {
    return Response.json({ error: `AgentCore call failed: ${e instanceof Error ? e.name : "unknown"}` }, { status: 502 });
  }
}
