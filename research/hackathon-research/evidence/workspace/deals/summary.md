# deals-analyst summary

## Takeaways

- AI stakes are where the money went. SEC filings show $50.0B invested in OpenAI Series C during 2026 (DL-007, DL-008) and $10.0B more in Anthropic preferred stock in Q2 2026, plus a compute-linked facility of up to $20.0B (DL-010). Both labs signed large AWS compute deals, of about $100B each, tied to Trainium (DL-009, DL-011).
- Acquisitions are small and targeted: Decart's inference stack and team (DL-001, pending regulatory clearance), DuckLabs/DuckDB (DL-002), the Rivr and Fauna robotics companies (DL-003, DL-004) and the Bee wearable (DL-005). The 10-K calls 2025 acquisition spending immaterial (DL-006).
- The clearest bets for a hackathon idea are:
  - cheaper, faster inference on Amazon silicon (DL-019);
  - multi-model use on Bedrock (DL-020);
  - simpler analytics on AWS (DL-021);
  - robots for the last step of delivery (DL-022);
  - an assistant that goes with the user outside the home (DL-023);
  - AI tools for Indian sellers and exporters (DL-024).
- Partnerships that extend reach: Snowflake's $6B five-year AWS commitment (DL-015), and Amazon Leo airline deals with JetBlue and Delta, with service starting in 2027 and 2028 (DL-016, DL-017).

## Gaps

- No press-reported deal prices are used. Decart's widely reported price was left out because Amazon did not disclose it.
- Fauna, Rivr and Bee rest on news reports that quote Amazon confirmations. No Amazon press release was found for them.
- The DuckLabs and Decart closings are not confirmed on any primary page.
- No 2025-2026 regulator review page was found for these deals. The CMA's Amazon/Anthropic decision (September 2024) is outside the window and is not listed.
- Not covered: Amazon Industrial Innovation Fund deals (only tracker sources found), AWS Generative AI Accelerator equity and smaller AWS Marketplace partnerships. The 8-Ks of 2026-03-13, 2026-06-10/12, 2026-07-09, 2026-09-14 and 2026-12-04 were not opened; they are likely debt-related.

## Failed sources

- https://techcrunch.com/2025/07/22/amazon-acquires-bee-the-ai-wearable-that-records-everything-you-say/ - 403 blocked; an NBC copy was used instead.
- https://www.hpcwire.com/aiwire/2026/05/29/snowflake-expands-aws-collaboration-with-6b-commitment-to-accelerate-enterprise-agentic-ai-adoption/ - 403 blocked; Snowflake's investor-relations release was used instead.

## Skills invoked

- anthropic-skills:deep-research - invoked. Its method (plan queries, search widely, cross-check) was applied inline. Its subagent fan-out was not started, per the agent definition. 16 searches were run.
- social-media-skills:content-research-and-sourcing - invoked. Every amount was traced to an SEC filing or a company or counterparty announcement. News-only figures were dropped.
