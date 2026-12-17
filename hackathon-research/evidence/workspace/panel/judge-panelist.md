# judge-panelist

Shortlist scored: I07, I08, I09, I06, I10, I19, I16, I14, I11, I03

## Scores

```csv
idea_id,criterion,score,reason,evidence_ref,evidence_check
I07,idea_impact,4,"Names a Delhi-NCR quick-commerce shopper and New Year's Eve; but the strike evidence is mixed (platforms reported record orders)",P1;R2;W09,weak
I07,built_on_aws,3,"Lambda, EventBridge and DynamoDB do the work, but the signal feeds would be simulated and the model part is thin",P2;R3;R1,not_checked
I07,design_usability,4,"One checkout screen with an honest window is easy to grasp in a short demo",R7;R8,not_checked
I07,likely_execution,3,"Core loop is doable, but fog, strike and demand signals must be simulated and labelled as such",R4;R5;P5,not_checked
I07,demo_appeal,4,"Clear before and after at checkout with a New Year's Eve story; problem-first opening matches winning demos",R8;W08;W02,not_checked
I07,overall,4,"Strong named-user story and clear demo; AWS depth is moderate",P1;R2;R3,weak
I08,idea_impact,4,"Wrong-product is the 2nd top complaint (14.8%) for wedding and festive shoppers; the festive rise claim is a full-year figure tied to sale traffic",P1;R2;W08,weak
I08,built_on_aws,4,"Rekognition and Bedrock vision do the main work, like JunkSnap's photo check; needs visible AWS in the video",P2;R3;W08;R1,ok
I08,design_usability,4,"Snap, verdict, refund is a three-step flow a judge understands at once",R7;R8;W08,not_checked
I08,likely_execution,3,"Matching a photo to a listing (colour, size tag, SKU) reliably in 3.5 days is risky; needs a curated image set",R4;R5;P5,not_checked
I08,demo_appeal,5,"Photo in, mismatch caught, instant refund is highly visual and fits a 3-minute video",R8;W08;W10,not_checked
I08,overall,4,"Photo-check flow like JunkSnap's with a clear user; execution risk is the vision accuracy",P1;P2;W08,weak
I09,idea_impact,4,"Fixed wedding dates and a named family shopper; the wedding-season behaviour is a stated hypothesis",P1;R2,weak
I09,built_on_aws,2,"Lambda, DynamoDB and EventBridge Scheduler are a plain host-style stack with no model or AWS-heavy decision",P2;R3;W04;R1,not_checked
I09,design_usability,4,"'Arrives with X days to spare' badge is instantly clear",R7;R8,not_checked
I09,likely_execution,4,"Simple core loop, finishable in 4 days; delivery estimates would be simulated",R4;R5,not_checked
I09,demo_appeal,3,"Easy to show but visually plain, with no AWS moment to show",R8;W04,not_checked
I09,overall,3,"Feasible and relevant but thin on AWS, which hurts against past winners",R3;P2;W04,not_checked
I06,idea_impact,4,"North Indian winter routines in Hinglish for older Echo devices is a real gap",P1;P4;R2;R7,not_checked
I06,built_on_aws,3,"Alexa Skills Kit, Lambda and Polly are AWS, but Alexa+ itself cannot be extended and the voice layer is mostly Alexa",P2;R3;R1,not_checked
I06,design_usability,4,"Voice and Hinglish match what winners did for their users",R7;P4;W01,not_checked
I06,likely_execution,3,"A skill is quick to build, but device testing and Alexa+ behaviour on older Echos cannot be shown reliably",R4;R5,not_checked
I06,demo_appeal,3,"Voice demo is charming but hard to film clearly, with no visible AWS",R8;W01,not_checked
I06,overall,3,"Good theme fit; weak AWS visibility and demo risk",R3;R8;P4,not_checked
I10,idea_impact,3,"Small Hindi sellers at festive peaks fit, but there is no seller-voice evidence",R2;P1,not_checked
I10,built_on_aws,4,"Bedrock and Strands Agents do the work; the Ads MCP Server is not AWS",P2;P6;R3;W02,not_checked
I10,design_usability,3,"Listing in, ad and campaign out is clear, but a campaign needs an Ads account to be real",R7;R8,not_checked
I10,likely_execution,3,"Ads MCP Server access may be gated, so a mock would be needed and labelled",R4;R5;P5,not_checked
I10,demo_appeal,3,"Creatives are visual, but the campaign part would be simulated",R8;W02,not_checked
I10,overall,3,"Decent agent idea; dependency on a gated external API",R5;R4,not_checked
I19,idea_impact,4,"Names a delivery associate in Delhi fog with Hindi voice; fog evidence covers flights and trains, not roads",P1;P4;R2;R7,weak
I19,built_on_aws,4,"Location Service, Lambda, Polly and EventBridge work together like Dhuaan and Vayu",P2;R3;W11;W09,not_checked
I19,design_usability,4,"Map plus spoken Hindi prompts is easy to understand",R7;P4;W11,not_checked
I19,likely_execution,3,"Routing logic is doable, but fog data and route re-sequencing need simulation",R4;R5;W11,not_checked
I19,demo_appeal,4,"Map, fog trigger and Hindi voice make a clear demo",R8;W09;W11,not_checked
I19,overall,4,"Strong user and AWS fit; the road-fog evidence is an inference",P1;P2;P4;W11,weak
I16,idea_impact,4,"Failed first attempts are a proven Amazon problem and unstructured Indian addresses hit fog-night drivers",P1;R2,ok
I16,built_on_aws,5,"Bedrock and Location Service do the main work, with Polly Hindi output, like JunkSnap",P2;P4;R3;W08;W01,ok
I16,design_usability,4,"Messy address in, structured address plus a one-tap question out is simple",R7;P4;W01,not_checked
I16,likely_execution,4,"Text-in, text-out single flow; fits one working flow in 4 days",R4;R5;W09,not_checked
I16,demo_appeal,4,"Before and after of an address plus a map is clear; the 74.4% figure comes from one talk",R8;W08;W09,ok
I16,overall,5,"Named user, Hindi output, AWS does the hard part, one flow; best fit with winner patterns",P1;P2;P4;W08;R3,ok
I14,idea_impact,2,"Developer toil, not winter or festive, and no named Indian user",R2;P1,ok
I14,built_on_aws,4,"Bedrock, Strands Agents and Step Functions do the work, like Beacon",P2;P6;W02;R3,ok
I14,design_usability,3,"A reviewer brief is clear to developers but less so to a general judge",R8,not_checked
I14,likely_execution,4,"Agent plus tests plus brief is a doable loop; many such tools already exist",R4;W02,not_checked
I14,demo_appeal,3,"Text-heavy demo; the theme link is weak",R8;W02,not_checked
I14,overall,3,"Technically sound; misses the theme and user story",R2;P1;W02,not_checked
I11,idea_impact,2,"Cost tool for builders with no winter link or named user",R2;P1,not_checked
I11,built_on_aws,4,"AWS chips are central, but the tool is benchmark plumbing",P2;R3,not_checked
I11,design_usability,3,"A cost table is clear, but judges see numbers rather than a user outcome",R8,not_checked
I11,likely_execution,2,"Real benchmarks on Trainium and Inferentia in 3.5 days risk quota and account limits that blocked past winners' Bedrock",R4;R5;W02;W12,not_checked
I11,demo_appeal,2,"Waiting on benchmarks and reading tables makes a weak 3-minute video",R8;W02,not_checked
I11,overall,2,"Off theme and high execution risk",R2;R4;W12,not_checked
I03,idea_impact,3,"Seller bot burning budget on a sale night fits, but Bedrock Gateway already has per-user dollar limits (gated preview)",R2;P1,weak
I03,built_on_aws,4,"AgentCore, Bedrock, DynamoDB and CloudWatch do the real work",P2;R3;W02,weak
I03,design_usability,4,"A live meter with a cap hit is easy to read",R7;R8,not_checked
I03,likely_execution,4,"Meter plus cutoff is a small loop; AgentCore access may be gated",R4;R5;W09,not_checked
I03,demo_appeal,4,"Spend gauge hitting the cap on a Hinglish sale-night replay is visual",R8;W08,not_checked
I03,overall,3,"Duplicates a native Amazon feature now in preview, which weakens the improvement story",R3;P2,weak
```

## Top 3

1. I16 — named user, Hindi output, Bedrock and Location Service do the work, one flow a team can finish.
2. I08 — a photo-check demo is the most visual one, with AWS vision doing the main work; vision accuracy is the risk.
3. I07 — strong checkout story and demo; the strike evidence is mixed and AWS depth is moderate.

## Evidence checks

- I16: opened https://dev.to/kazuya_dev/aws-reinvent-2025-behind-the-curtain-how-amazons-ai-innovations-are-powered-by-aws-inv211-fda; holds — 2,500 hours saved and 74.4% fewer first-time delivery defects are on the page, but it is one talk; the agent classifies address type, not Hindi rewriting, so the idea extends it.
- I08: opened https://www.clickpost.ai/blog/ecommerce-consumer-complaints-statistics-india; weak — wrong product is 14.8% and rose 25.2% to 75,426, but that is a full-year comparison and the page ties it to sale-event traffic, not a festive-only figure; the source is an aggregator of the National Consumer Helpline data.
- I03: opened https://www.aboutamazon.com/news/aws/aws-re-invent-2026-ai-news-updates; weak — Bedrock Gateway already offers a per-user, group or role dollar limit and smart routing, both in gated preview (1 Dec 2026); AgentCore spending limits are not mentioned, so the gap is narrower than the idea states.
- I07: opened https://inc42.com/buzz/delivery-platforms-log-record-festive-orders-despite-gig-workers-strike/; weak — confirms the 25 and 31 Dec 2025 strikes and the unions' demand to end 10 to 15-minute targets, but does not mention Amazon Now and reports record orders; delay and cancellation claims rest on other sources (CA-015), which `evidence/workspace/verification/report.md` marks confirmed.

## Skills invoked

- `social-media-skills:content-research-and-sourcing` (FACTS): used to trace load-bearing claims to the opened pages, and to treat aggregator pages as leads, not primary sources.
