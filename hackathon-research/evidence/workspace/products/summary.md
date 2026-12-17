# product-mapper summary

## Takeaways

- 59 lines (55 sourced, 2 UNVERIFIED, 2 Inference). All source dates fall between 2026-01-06 and 2026-12-01, inside the window. Internal lines: 6 (smart delivery glasses, Proteus, STARK, Vulcan, India driver safety AI, India Driver app).
- Agentic AI runs through every segment. AWS made the AgentCore harness GA (June 17) and shipped Ergo, Greenlight, AWS Context and Bedrock Gateway at re:Invent 2026 (Nov 30 to Dec 4). Rufus became Alexa for Shopping (May 13). Seller Assistant gained always-on Workflows and a plugin for Amazon Quick and Claude (Sept 23). Amazon Ads launched Ads Agent and an Ads MCP Server (Sept 30). Health AI moved from the One Medical app onto Amazon.com (Jan to Mar).
- AWS is consolidating AI coding onto Kiro. The Amazon Q Developer IDE plugins entered sunset (Apr 30), while Kiro gained GovCloud, iOS (gated preview) and Kiro Crew. A 2026 sunset wave also covers DevOps Guru, WorkMail, Infrastructure Composer, Managed Blockchain and several WorkSpaces features.
- India: Alexa+ launched on Sept 16 in English, Hindi and Hinglish, with Swiggy, Zomato and MakeMyTrip integrations "coming soon". A free Seller Assistant in English and Hinglish launched June 15. Amazon Now added 100+ urban fulfilment centres (June 17). Operations disclosed AI safety alerts and Driver app navigation for unstructured addresses (Apr 24).
- Hackathon-friendly surfaces: Alexa+ partner integrations, the Amazon Ads MCP Server (Lite), Seller Assistant workflows and Kiro.

## Gaps

- No 2026 Amazon devices hardware event was found. Payments (Amazon Pay, Pay by Bank) and Prime Video Ultra pricing stay UNVERIFIED. Amazon Music, Buy with Prime, Amazon Pharmacy delivery expansion and Alexa+ Japan details were not covered.
- The AWS News Blog re:Invent 2026 roundup was not found, so re:Invent items come from the aboutamazon briefing. Items without tile dates use the page update date (2026-12-04, medium confidence).
- The AWS weekly roundup of Feb 23, 2026 rendered only its headline, so PM-021 is medium confidence.
- Playwright works. The tool writes logs to the shared `.playwright-mcp/` folder at the repo root, outside this agent's write boundary.
- 25 fetches used (24 WebFetch, 1 Playwright).

## Failed sources

- https://aws.amazon.com/blogs/aws/top-announcements-of-aws-reinvent-2026/: 404.
- https://www.aboutamazon.co.uk/news/retail/pay-by-bank: 404 (guessed URL).
- https://aws.amazon.com/blogs/machine-learning/icymi-what-landed-for-ai-builders-in-october-2026/: body JS-only/truncated in WebFetch.
- https://aws.amazon.com/blogs/machine-learning/icymi-what-landed-for-ai-builders-in-august-2026/: body JS-only/truncated in WebFetch.
- https://aws.amazon.com/blogs/aws/top-announcements-of-the-aws-summit-in-new-york-2026/: WebFetch truncated; recovered with Playwright.

## Skills invoked

- anthropic-skills:deep-research: invoked. Its planning and cross-checking were applied inline; the subagent fan-out was skipped as instructed.
- social-media-skills:content-research-and-sourcing: invoked. Every claim was traced to an Amazon or AWS page, and claims without an Amazon page were marked UNVERIFIED.
