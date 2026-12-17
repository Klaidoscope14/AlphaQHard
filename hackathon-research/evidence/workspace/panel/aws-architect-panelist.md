# aws-architect-panelist

Shortlist scored: I07, I08, I09, I06, I10, I19, I16, I14, I11, I03

## Scores

```csv
idea_id,criterion,score,reason,evidence_ref,evidence_check
I07,stack_fit,4,"Lambda, EventBridge, DynamoDB, SNS and Amplify fit a promise engine; SageMaker is optional, a rules or Bedrock scorer is enough.","S07, CA-015, CA-019",not_checked
I07,buildable,4,"Simulated with public weather data (Open-Meteo or IMD) plus a synthetic order and strike calendar; a rules engine and a checkout mock fit in 3.5 days.","CA-030",not_checked
I07,low_risk,4,"No Amazon API needed; the only soft part is that the ETA model is synthetic, so say so in the demo.","CA-030",not_checked
I07,overall,4,"Solid serverless demo with a clear festive story; a modest AWS footprint.","CA-030",not_checked
I08,stack_fit,5,"Bedrock vision (or Rekognition) with S3, Step Functions and DynamoDB is a natural fit and the core of the product.","CA-012, CA-014",not_checked
I08,buildable,4,"Photo upload, vision compare and a decision flow are all managed services; build the listing catalogue from public product images.","CA-032",not_checked
I08,low_risk,3,"Vision accuracy on colour, size tag and SKU label is the weak spot (blurry phone photos); Amazon listing data is not available, so use a mock catalogue.","CA-032",weak
I08,overall,4,"Strong AWS-centred AI demo; keep the scope to 3 or 4 item types.","CA-012",not_checked
I09,stack_fit,3,"Lambda, DynamoDB, EventBridge Scheduler and SNS are correct but generic; no AWS AI or agent service is central.","CA-010, CA-011",not_checked
I09,buildable,5,"Mostly CRUD plus scheduled reminders; very easy to finish and polish.","CA-010",not_checked
I09,low_risk,4,"Delivery estimates must be mocked since Amazon.in data is private; the logic is simple so the risk is low.","CA-011",not_checked
I09,overall,3,"Buildable but thin on AWS depth and on differentiation.","CA-010",not_checked
I06,stack_fit,4,"Alexa Skills Kit backed by Lambda, DynamoDB, EventBridge Scheduler and Polly is a real AWS stack.","PM-038, CA-026",ok
I06,buildable,3,"A custom skill is doable but needs a developer account, a simulator-only demo, and mocked geyser and weather control.","PM-038",ok
I06,low_risk,2,"hi-IN is a supported locale but Hinglish is not listed; Alexa+ is gated and the older-device claim is not testable; account linking and smart-home control are fragile.","PM-038, CA-024",ok
I06,overall,3,"Charming local idea, but depends on Alexa tooling the team cannot fully reach.","CA-034",ok
I10,stack_fit,5,"Bedrock, Strands Agents, MCP and S3 are the AWS agent story, and the idea uses them centrally.","PM-043, PM-044",weak
I10,buildable,3,"Creative generation in Hindi or Hinglish is easy; the campaign step needs a mock MCP server because the Ads MCP Server (Lite) access could not be confirmed.","PM-044",weak
I10,low_risk,2,"The Ads MCP Server needs advertiser access and approvals and its docs page could not be read; the demo has to run on a simulated server.","PM-044",weak
I10,overall,3,"Good agent demo if built on a mock Ads API; the real integration is unlikely in time.","PM-044",weak
I19,stack_fit,4,"Amazon Location Service routes, Lambda, EventBridge and Polly (Hindi voice) are well matched; IoT Core is optional.","PM-052, PM-053",weak
I19,buildable,4,"Public fog or visibility data with OpenStreetMap-style routes and a map UI is feasible; the re-sequencing logic is small.","PM-052, CA-020",weak
I19,low_risk,4,"No Amazon data needed; a Mumbai region listing for Location Service could not be confirmed from the docs page, and a map UI can eat time.","PM-052",weak
I19,overall,4,"Strong worker-safety story with sound services; keep the map small.","PM-052, CA-021",weak
I16,stack_fit,5,"Bedrock for address parsing with Location Service geocoding, Polly and DynamoDB is a clean fit.","EB-028, PM-053",not_checked
I16,buildable,4,"Use a synthetic set of messy Indian addresses; the LLM parse plus a one-tap question flow is quick to build.","EB-028",not_checked
I16,low_risk,3,"Geocoder quality on landmark addresses is uncertain and Amazon's address data is private; results will look best on curated samples.","DL-022",weak
I16,overall,4,"A good LLM-centred demo, but the quality claim needs honest measurement.","EB-028",not_checked
I14,stack_fit,5,"Strands Agents on AgentCore Runtime (available in Mumbai) with Bedrock, Step Functions and CodeBuild is the AWS agent stack, used centrally.","EB-027, EB-029",ok
I14,buildable,4,"A GitHub webhook to Lambda to a Strands agent that posts a PR comment is a known pattern; run tests on a small sample repo.","EB-027",ok
I14,low_risk,3,"Reviewer-brief quality and running tests safely in CodeBuild are fiddly; keep the sample repo tiny. Festive theme fit is weak.","EB-027",ok
I14,overall,4,"A dependable agent build with an easy 3-minute demo.","EB-027, EB-030",ok
I11,stack_fit,4,"Graviton, Inferentia and Trainium on EC2 with SageMaker is genuinely AWS-centred.","CX-004, PM-007",not_checked
I11,buildable,2,"Benchmarking on Inferentia or Trainium needs Neuron compilation, instance quotas and hours of runtime; a real benchmark does not fit in 3.5 days or the free tier.","PM-007",not_checked
I11,low_risk,1,"Quota approvals, spend, regional instance availability (Mumbai unchecked) and Neuron model support all can fail; a fallback of published price tables is not a working product.","CX-013",not_checked
I11,overall,2,"Interesting and on-trend but the least feasible for a student team.","CX-005",not_checked
I03,stack_fit,5,"AgentCore Observability, Bedrock usage data, Lambda, DynamoDB and CloudWatch alarms are central; token usage is a documented CloudWatch metric.","EB-017, PM-013",ok
I03,buildable,4,"Meter tokens from Bedrock response usage fields in a wrapper, keep per-user counters in DynamoDB, and pause or downgrade at the cap; a Hinglish seller bot is easy.","EB-017",ok
I03,low_risk,4,"AgentCore Observability and Gateway are listed for Mumbai; the harness is generally available; the dollar-limit feature is in gated preview so build the cap yourself.","PM-003",ok
I03,overall,5,"Clear AWS-native problem with a fresh source (7 Dec 2026) and a punchy demo of a bot hitting its cap.","EB-017, PM-013",ok
```

## Suggested stack

- I07: Lambda, EventBridge, DynamoDB, SNS, Amplify, optional Bedrock explainer; risky parts: synthetic ETA model, weather and strike signals are mocked.
- I08: Bedrock vision or Rekognition, S3, Step Functions, Lambda, DynamoDB; risky parts: photo accuracy, no real listing catalogue.
- I09: Lambda, DynamoDB, EventBridge Scheduler, SNS, Amplify; risky parts: delivery estimates are mocked, thin AWS depth.
- I06: Alexa Skills Kit, Lambda, DynamoDB, EventBridge Scheduler, Polly; risky parts: Hinglish locale, Alexa+ access, smart-home control, account linking.
- I10: Bedrock, Strands Agents, Amazon Ads MCP Server (use a mock MCP server), S3, Lambda; risky parts: Ads MCP access and approvals, Hindi creative quality.
- I19: Amazon Location Service, Lambda, EventBridge, Polly, DynamoDB; risky parts: regional availability of Location features unconfirmed, map UI time.
- I16: Bedrock, Amazon Location Service geocoding, Lambda, SNS, DynamoDB, Polly; risky parts: geocoder quality on landmark addresses, synthetic address data.
- I14: Strands Agents on AgentCore Runtime, Bedrock, Lambda, Step Functions, CodeBuild, GitHub webhook; risky parts: safe test execution, brief quality.
- I11: EC2 (Graviton, Inferentia, Trainium), SageMaker AI, Step Functions, CDK; risky parts: instance quotas, Neuron compilation, cost, Mumbai availability.
- I03: Bedrock, AgentCore Observability, Lambda, DynamoDB, CloudWatch alarms, SNS; risky parts: CloudWatch metric lag (meter in code as well), preview budget features.

## Top 3

1. I03 — most AWS-native, fresh evidence, Mumbai-ready and easy to demo.
2. I14 — central use of Strands and Bedrock with a known, buildable pattern.
3. I19 — strong worker-safety story on public data; check Location Service region and keep the map small.

## Evidence checks

- I03: opened https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/observability.html; holds — token usage is listed among CloudWatch metrics.
- I03, I14: opened https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html; holds — Mumbai supports Runtime, Gateway, Observability, Memory and the harness.
- I06: opened https://developer.amazon.com/en-US/docs/alexa/custom-skills/develop-skills-in-multiple-languages.html; weak — hi-IN is a locale, Hinglish is not mentioned.
- I10: opened https://advertising.amazon.com/API/docs/en-us/guides/amazon-ads-mcp-server/overview; weak — page needs JavaScript, access terms not readable.
- I19, I16: opened https://docs.aws.amazon.com/location/latest/developerguide/location-regions.html; weak — the page gave no region list, so Mumbai is unconfirmed.
- I07, I08, I09, I11, I16: not opened by me; relied on `evidence/workspace/verification/report.md` verdicts (for example CA-032 and DL-022 confirmed as inference, CA-011 to CA-014 secondary-sourced via ClickPost).

## Skills invoked

- social-media-skills:content-research-and-sourcing (FACTS: ascend to primary docs, test claims, record sources); applied to AWS documentation and the verification report.
