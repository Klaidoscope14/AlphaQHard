# Amazon dossier (Dec 2025 to Dec 2026)

Built 12 Dec 2026 from the Phase 2 research files, using only findings that passed the Phase 4 and 5 fact-check rounds or were not sampled and carry a source. Each finding id (for example `PM-003`) points to a line in `evidence/workspace/<agent>/findings.jsonl` with its URL and date. This is research for a hackathon idea, not investment advice.

## Products

Amazon spent 2026 putting agents on every surface. An add-on to an existing Amazon agent fits the year's direction (PM-058).

- **AWS agent platform.** The AgentCore harness went generally available in June (PM-013), with web search (PM-015) and a managed knowledge base (PM-014). At re:Invent 2026 AWS added Bedrock Gateway, which sets dollar limits per user, group or role and routes requests across a model family (PM-003). It also added Greenlight, which keeps agents within rules (PM-002), Claude Managed Agents (PM-012) and the Ergo open-weights model on Trainium3 (PM-001).
- **Developer tools are consolidating on Kiro.** The Q Developer IDE plugins are being sunset (PM-022). Kiro gained GovCloud (PM-021), an iPhone app (PM-017) and Kiro Crew, a shared team workspace (PM-009). The DevOps Agent now reviews release readiness (PM-018), and Project C2 hunts bugs with automated reasoning (PM-010). This makes Kiro the likeliest devtools target (PM-059).
- **Retirements** show where AWS is pulling back: DevOps Guru (PM-023), WorkMail (PM-024), the Infrastructure Composer console (PM-025) and Managed Blockchain (PM-026).
- **Alexa.** Alexa+ reached all U.S. and Canadian customers (PM-029) and launched in India in English, Hindi and Hinglish (PM-038). It added Alexa.com (PM-032), Samsung TVs (PM-030) and booking partners (PM-031). Rufus was renamed Alexa for Shopping (PM-028).
- **Sellers and ads.** Seller Assistant gained memory and workflows (PM-041). Amazon India launched a free Hinglish seller assistant on Bedrock (PM-042). Amazon Ads launched Ads Agent (PM-043), an Ads MCP Server (PM-044) and ad formats inside shopping conversations (PM-045).
- **India operations.** Amazon India announced Driver app work on unstructured addresses (PM-053), plus AI alerts for unsafe driving and rest breaks for delivery associates (PM-052). It is opening more than 100 urban fulfilment centres for Amazon Now (PM-054).
- **Other.** One Medical's Health AI went live (PM-039) and reached Amazon.com (PM-040). Amazon also announced delivery smart glasses (PM-048), new warehouse robots (PM-049, PM-050, PM-051) and Prime Video Clips (PM-047).

### Sources

- https://www.aboutamazon.com/news/aws/aws-re-invent-2026-ai-news-updates
- https://aws.amazon.com/blogs/aws/top-announcements-of-the-aws-summit-in-new-york-2026/
- https://docs.aws.amazon.com/general/latest/gr/sunset_services.html
- https://www.aboutamazon.in/news/devices-and-alexa/alexa-plus-launch-india
- https://www.aboutamazon.in/news/small-business/amazon-seller-assistant-ai-tool-india
- https://advertising.amazon.com/library/news/unboxed-2026-news-announcements
- https://press.aboutamazon.com/in/2026/4/amazon-india-to-invest-over-inr-2800-crore-usd-300m-to-advance-associate-safety-and-wellbeing-and-strengthen-its-pan-india-operations-network
- https://press.aboutamazon.com/in/2026/6/amazon-doubles-down-on-expansion-of-amazon-now-plans-to-launch-over-100-urban-fulfillment-centers-offering-4x-more-selection-delivered-in-minutes

## Engineering blogs

Amazon's own engineering writing names the problems it still has.

- **Builders spend little time coding.** Amazon Stores developers spend about 30% of their time writing code (EB-020), and its builders spend most of their time on other tasks (EB-029). Prime Video says AI-generated multi-file changes jam code review, which was built for humans (EB-027). The bottleneck is moving from writing code to reviewing agent output and toil (EB-030).
- **Agent cost and capacity.** Bedrock serving must ration scarce accelerators across regions (EB-009, EB-010), and Amazon Ads runs over 10,000 GPUs with daily hardware faults (EB-026). AWS says agent token cost is hard to control, and spikes go unnoticed because billing lags by hours (EB-017, EB-031). Its Infinity runtime suspends agents waiting on tools (EB-016).
- **Event systems and overload.** Amazon Key's coupled architecture cascaded failures and had no event schemas (EB-001, EB-002). It built its own validation because EventBridge has none natively (EB-003, EB-004). The Builders' Library covers dependency overload and noisy neighbours (EB-005, EB-006, EB-007, EB-008).
- **Manual review at scale.** Prime Video replaced manual artwork review with a Bedrock and Strands agent (EB-022) and moved away from manual metric monitoring (EB-023).
- **Alexa+.** Errors compound across a multi-step LLM pipeline under a one-to-two-second budget (EB-024). The fixes included prompt caching and coarser APIs (EB-025).
- **Logistics.** An address-correction agent cut first-time delivery defects (EB-028). Middle-mile plans break when demand shifts (EB-013, EB-014), and plans optimised separately with vendors cost both sides (EB-015).

### Sources

- https://dev.to/kazuya_dev/aws-reinvent-2025-accelerate-developer-productivity-with-amazons-generative-ai-approach-amz309-4noe
- https://dev.to/kazuya_dev/aws-reinvent-2025-behind-the-curtain-how-amazons-ai-innovations-are-powered-by-aws-inv211-fda
- https://dev.to/aws/dev-track-spotlight-ai-native-development-strategies-and-impact-across-amazon-and-aws-dev323-593j
- https://aws.amazon.com/blogs/opensource/introducing-agent-tokenomics-framework-govern-and-optimize-agentic-ai-costs-on-amazon-bedrock-agentcore/
- https://www.amazon.science/publications/taming-inference-workloads-at-global-scale-foundation-model-serving-in-amazon-bedrock
- https://aws.amazon.com/blogs/architecture/mastering-millisecond-latency-and-millions-of-events-the-event-driven-architecture-behind-the-amazon-key-suite/
- https://www.amazon.science/blog/navigating-uncertainty-in-amazons-middle-mile-network

## Deals

Amazon's big money in the window went into minority AI stakes and compute deals, not large acquisitions (DL-026, DL-006).

- **OpenAI.** Amazon committed to OpenAI Series C preferred stock (DL-007) and had invested $50.0 billion by 30 September 2026 (DL-008). OpenAI's AWS agreement grew, with Trainium capacity and AWS distributing OpenAI's agent platform (DL-009).
- **Anthropic.** Amazon made further investments and set up a compute-linked financing facility (DL-010, DL-013). Anthropic committed to long-term AWS spend on Trainium and Graviton (DL-011), and Claude powers Connect, Kiro and Quick (DL-012). Private AI stakes are now a large balance-sheet item (DL-014). Funding two model labs signals that Amazon's own models do not cover its needs (DL-020).
- **Acquisitions.** Decart's optimisation stack, for faster inference on Graviton and Trainium (DL-001, DL-019). DuckLabs, the company behind DuckDB (DL-002, DL-021). Robotics firms Rivr, which makes stair-climbing delivery robots (DL-004), and Fauna (DL-003); both point at the doorstep as a costly gap (DL-022). Bee, the wearable (DL-005, DL-023).
- **Partnerships.** Snowflake's Graviton and AI commitment (DL-015). Amazon Leo in-flight Wi-Fi with Delta and JetBlue, where service is years away (DL-016, DL-017, DL-025).
- **India.** A multi-year investment plan ties growth to AI tools for small sellers and to exports (DL-018, DL-024).

### Sources

- https://www.sec.gov/Archives/edgar/data/1018724/000101872426000040/amzn-20260930.htm
- https://www.sec.gov/Archives/edgar/data/1018724/000110465926021050/tm267374d1_8k.htm
- https://openai.com/index/amazon-partnership/
- https://www.aboutamazon.com/news/company-news/amazon-invests-additional-5-billion-anthropic-ai
- https://www.aboutamazon.com/news/company-news/amazon-decart-ai-optimization
- https://www.aboutamazon.com/news/company-news/aws-ducklabs
- https://siliconangle.com/2026/03/20/amazon-acquires-last-mile-delivery-robot-startup-rivr/
- https://www.aboutamazon.com/news/company-news/amazon-35-billion-india-investment

## Stock

Window: 2025-12-10 to 2026-12-10, adjusted close from yfinance. This is context for the team, not investment advice.

- AMZN returned 7.81% (MQ-001) over the window. MSFT returned -6.96% (MQ-002), GOOGL -14.83% (MQ-003), META 0.22% (MQ-004), WMT 11.03% (MQ-005) and SHOP -13.19% (MQ-006). Of the six tickers, only WMT did better than AMZN.
- AMZN's maximum drawdown was -19.64% (MQ-007), from a peak on 2026-01-09 to a trough on 2026-02-13.
- Earnings reactions, on the first session after each quarterly results 8-K: -5.55% (MQ-008) on 2026-02-06, 0.77% (MQ-009) on 2026-04-30, 15.32% (MQ-010) on 2026-07-31 and -1.41% (MQ-011) on 2026-10-30.
- Large moves not explained by earnings: 5.60% (MQ-013) on 2026-04-09, after the shareholder letter was furnished in an 8-K, and 6.12% (MQ-015) on 2026-11-04, a market-wide day when most peers rose too.

### Sources

- https://finance.yahoo.com/quote/AMZN/history/
- https://finance.yahoo.com/quote/MSFT/history/
- https://www.sec.gov/Archives/edgar/data/1018724/000101872426000024/amzn-20260730.htm
- https://www.sec.gov/Archives/edgar/data/1018724/000110465926041034/tm263815d2_8k.htm

## Capex

Source: Amazon's SEC filings (XBRL), quarters 2024Q4 to 2026Q3. Capex is purchases of property and equipment from the cash-flow statement. Segment figures are net additions to property and equipment by segment.

- Capex was USD 77,259,000,000 (CX-001) in 2026Q3, up 120.1% (CX-001) from a year earlier.
- Over the trailing four quarters, capex was USD 215,192,000,000 (CX-002), up 79.1% (CX-002) on the prior four quarters.
- Capex rose in every quarter from 2025Q1 to 2026Q3 (CX-003).
- AWS took USD 57,116,000,000 (CX-004) of net additions in 2026Q3, which is 73.0% (CX-004) of the total. Over the trailing four quarters its share was 73.9% (CX-005), up from 66.1% (CX-005).
- North America net additions grew 68.2% (CX-006) year on year in 2026Q3. International jumped 321.7% (CX-007) from a small base. Corporate stayed small, at USD 548,000,000 (CX-008) in 2026Q3.
- Technology and infrastructure expense rose only 23.6% (CX-010) over the trailing four quarters. The ratio of capex to that expense climbed from 1.18 (CX-011) in 2024Q4 to 2.22 (CX-011) in 2026Q3. Amazon is building far faster than its running costs are growing, and the build is mostly for AWS.

### Sources

- https://www.sec.gov/Archives/edgar/data/1018724/000101872426000040/
- https://www.sec.gov/Archives/edgar/data/1018724/000101872426000004/

## Competitors

- **Cloud.** AWS still leads cloud infrastructure, but Microsoft and Google are growing faster (CA-001, CA-002). Neoclouds are growing fastest of all (CA-003), and AI-specific services are now a large slice of the market (CA-004). Cheap, simple AWS AI tooling for Indian students and sellers is an opening (CA-033).
- **Ads.** Amazon is a distant third behind Meta and Google (CA-005, CA-006). Self-serve festive ad creatives for small Indian sellers are white space (CA-035).
- **Indian quick commerce.** Amazon Now is a late, small entrant behind Blinkit, Zepto and Instamart (CA-007, CA-008), though Amazon plans a big expansion (CA-009). Amazon is also small in festive fashion (CA-010).
- **Complaints.** Amazon draws many Indian consumer-helpline complaints (CA-011). Non-delivery and wrong-product complaints lead the categories (CA-012, CA-013), and wrong-product complaints rose during a rival's festive sale (CA-014). A verification and instant-resolution assistant could set Amazon apart (CA-032).
- **Winter disruption.** Delivery workers, including Amazon's, struck on Christmas Day and New Year's Eve 2025 (CA-015, CA-016, CA-017). They demanded an end to 10-minute targets (CA-018). The government then asked platforms to drop 10-minute promises, yet sub-10-minute ETAs were still shown (CA-019). Delhi fog disrupted flights and trains (CA-020, CA-021). A disruption-aware delivery layer for north India is an open idea (CA-030).
- **Assistants and music.** Reviewers rate Gemini for Home as freer and better on old devices than Alexa+ (CA-024, CA-025, CA-026), which leaves room for winter routines that work on older Echos (CA-034). In music, Spotify and YouTube Music led growth (CA-022).

### Sources

- https://www.srgresearch.com/articles/cloud-market-growth-rate-surges-to-well-over-50-per-year-q3-revenues-reach-168-billion
- https://www.marketingdive.com/news/meta-to-surpass-google-in-digital-ad-revenue-for-first-time-emarketer/817384/
- https://india.entrepreneur.com/business-news/blinkit-leads-indias-qcom-space-as-average-daily-orders-shoot-up-report
- https://www.clickpost.ai/blog/ecommerce-consumer-complaints-statistics-india
- https://www.aljazeera.com/features/2026/1/28/india-curbs-grocery-under-10-minutes-but-riders-must-still-fatally-race
- https://www.newsonair.gov.in/dense-fog-disrupts-flights-and-trains-in-delhi-ncr/
- https://www.bgr.com/2307470/gemini-vs-alexa-plus-best-home-assistant/

## Struggle map

Twelve struggles, merged from the research in Phase 3 (full text in `evidence/workspace/struggle_map.md`).

- **S01** Developer time goes to toil, tickets and reviewing agent output, not coding (EB-020, EB-027, EB-029, EB-021).
- **S02** Tightly coupled event systems cascade failures and lack schema validation (EB-001, EB-002, EB-003, EB-004).
- **S03** Dependency latency and noisy neighbours overload shared services (EB-005, EB-006, EB-007, EB-008).
- **S04** Scarce, costly accelerators and hard-to-control agent token spend (EB-009, EB-010, EB-026, EB-017, EB-016).
- **S05** Manual review and monitoring at Prime Video scale (EB-022, EB-023).
- **S06** The Alexa+ pipeline compounds errors under tight latency, and trails Gemini on access (EB-024, EB-025, CA-024, CA-026).
- **S07** Indian delivery breaks down on peak winter nights: strikes, New Year's Eve and fog (CA-015, CA-016, CA-017, CA-018, CA-019, CA-020, CA-021).
- **S08** Amazon is a late, small player in Indian quick commerce and festive fashion (CA-007, CA-008, CA-010, CA-009).
- **S09** Wrong-product, non-delivery and refund complaints dominate Indian e-commerce grievances (CA-011, CA-012, CA-013, CA-014).
- **S10** Last-mile and address quality remain costly (EB-028, DL-003, DL-004).
- **S11** Amazon trails in ads and in music growth (CA-005, CA-006, CA-022).
- **S12** The cloud lead is narrowing as rivals and neoclouds grow faster in AI (CA-001, CA-002, CA-003, DL-008, DL-009, DL-011).

### Sources

- https://dev.to/kazuya_dev/aws-reinvent-2025-behind-the-curtain-how-amazons-ai-innovations-are-powered-by-aws-inv211-fda
- https://www.clickpost.ai/blog/ecommerce-consumer-complaints-statistics-india
- https://www.srgresearch.com/articles/cloud-market-growth-rate-surges-to-well-over-50-per-year-q3-revenues-reach-168-billion
