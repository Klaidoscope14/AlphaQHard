import sys, json
sys.stdout.reconfigure(encoding="utf-8")
K8 = "https://www.sec.gov/Archives/edgar/data/1018724/000110465926021050/tm267374d1_8k.htm"
Q3 = "https://www.sec.gov/Archives/edgar/data/1018724/000101872426000040/amzn-20260930.htm"
K10 = "https://www.sec.gov/Archives/edgar/data/1018724/000101872426000004/amzn-20251231.htm"
AA = "https://www.aboutamazon.com/news/"
rows = [
("Amazon signed an agreement to buy the proprietary technology behind the Decart Optimization Stack and hire Decart's co-founders and AI team to speed up inference on its Graviton and Trainium silicon; the price was not disclosed and completion is subject to customary closing conditions including regulatory clearance.",
 "acquisition:ai","n/a",AA+"company-news/amazon-decart-ai-optimization","2026-11-23","high","Pending regulatory clearance as of announcement. A press-reported price is excluded because Amazon did not disclose one."),
("Amazon signed a binding agreement to acquire DuckLabs, the Amsterdam company behind DuckDB, to make AWS analytics faster and cheaper; terms were not disclosed and the DuckDB open source project stays with the independent DuckDB Foundation under the MIT license.",
 "acquisition:cloud","n/a",AA+"company-news/aws-ducklabs","2026-08-26","high","Announced as expected to close soon; closing not confirmed on a primary page."),
("Amazon acquired Fauna Robotics, the New York maker of the Sprout child-sized humanoid robot, with founders and employees joining Amazon; financial terms were not disclosed.",
 "acquisition:devices","n/a","https://www.euronews.com/next/2026/03/25/amazon-acquires-fauna-robotics-the-startup-building-kid-sized-robots-for-the-home","2026-03-25","medium","News report citing an Amazon confirmation; no Amazon press release found."),
("Amazon acquired Rivr, a Zurich maker of four-legged wheeled stair-climbing last-mile delivery robots, and told third-party delivery contractors it wants them to field test the technology; terms were not disclosed.",
 "acquisition:logistics","n/a","https://siliconangle.com/2026/03/20/amazon-acquires-last-mile-delivery-robot-startup-rivr/","2026-03-20","medium","News report based on CNBC and an Amazon memo to contractors; no Amazon press release found."),
("Amazon agreed to acquire Bee, a San Francisco startup selling an AI wristband that listens to conversations and produces summaries, to-do lists and reminders; an Amazon spokesperson confirmed the plan and terms were not disclosed.",
 "acquisition:devices","n/a","https://www.nbcnewyork.com/news/business/money-report/amazon-to-buy-ai-company-bee-that-makes-wearable-listening-device/6344399/","2025-07-22","medium","News report with Amazon spokesperson confirmation; TechCrunch copy returned 403."),
("Amazon's FY2025 10-K states that acquisition activity completed during 2025 was for immaterial aggregate cash consideration, net of cash acquired.",
 "acquisition:other","n/a",K10,"2026-02-06","high","10-K Note 5, Acquisitions, Goodwill, and Acquired Intangible Assets."),
("On 27 February 2026 an Amazon subsidiary signed an equity commitment letter to buy OpenAI Series C Preferred Stock for an aggregate $35.0 billion, separate from and in addition to a $15.0 billion Series C purchase due on 31 March 2026, alongside an AWS cloud services arrangement and a joint collaboration making OpenAI models available to Amazon and on AWS.",
 "investment:ai","n/a",K8,"2026-02-27","high","8-K Items 1.01 and 8.01. Commitment terminates if not invested by 2028-12-31."),
("Amazon's Q3 2026 10-Q reports that during the nine months to 30 September 2026 Amazon invested $50.0 billion in OpenAI Series C Preferred Stock, including the remaining $21.3 billion of the commitment invested in Q3 2026.",
 "investment:ai","n/a",Q3,"2026-10-30","high","10-Q Note on non-marketable investments and Liquidity section."),
("OpenAI and Amazon announced that OpenAI's existing $38 billion AWS agreement expands by $100 billion over 8 years, including about 2 gigawatts of Trainium capacity, with AWS as exclusive third-party cloud distributor of the OpenAI Frontier agent platform and a co-developed Stateful Runtime Environment offered through Amazon Bedrock.",
 "partnership:cloud","external","https://openai.com/index/amazon-partnership/","2026-02-27","high","Counterparty's own announcement; the 10-Q also describes the $100.0 billion over 8.0 years expansion."),
("Amazon's Q3 2026 10-Q reports that in Q2 2026 Amazon invested $5.0 billion in Anthropic Series G nonvoting preferred stock, set up a financing facility for Anthropic of up to $20.0 billion tied to compute delivery milestones, and invested $5.0 billion in Series H nonvoting preferred stock that reduced the facility to $15.0 billion.",
 "investment:ai","n/a",Q3,"2026-10-30","high","10-Q non-marketable investments note."),
("Anthropic committed more than $100 billion over ten years to AWS technologies, securing up to 5 gigawatts of capacity across Graviton and Trainium2 to Trainium4, while Amazon invested $5 billion with up to $20 billion more tied to commercial milestones.",
 "partnership:cloud","external",AA+"company-news/amazon-invests-additional-5-billion-anthropic-ai","2026-04-20","high","Also on anthropic.com/news/anthropic-amazon-compute (2026-04-20)."),
("Amazon states that more than 100,000 organizations run Claude models on Amazon Bedrock and that Claude powers Amazon Connect, Kiro and Amazon Quick, with a Claude Platform on AWS offering announced using existing AWS accounts and billing.",
 "partnership:ai","external",AA+"company-news/amazon-invests-additional-5-billion-anthropic-ai","2026-04-20","high",""),
("Amazon's FY2025 10-K reports that in Q4 2025 Amazon invested $1.4 billion in a new convertible note from Anthropic.",
 "investment:ai","n/a",K10,"2026-02-06","high","The Q3 2026 10-Q totals Anthropic convertible note investments from Q3 2023 to Q4 2025 at $8.0 billion."),
("Amazon's Q3 2026 10-Q reports equity investments in private companies not accounted for under the equity method, primarily Anthropic nonvoting preferred stock and OpenAI preferred stock, at a carrying value of $143.7 billion on 30 September 2026 versus $16.2 billion on 31 December 2025.",
 "investment:finance","n/a",Q3,"2026-10-30","high","Valuation figure; capex-analyst and market-quant own wider financial analysis."),
("Snowflake signed a multi-year strategic collaboration agreement with AWS committing $6 billion in Graviton compute and AI spend on AWS over five years, and reported more than $7 billion in lifetime AWS Marketplace sales.",
 "partnership:cloud","external","https://investors.snowflake.com/news/news-details/2026/Snowflake-Expands-AWS-Collaboration-with-6B-Commitment-to-Accelerate-Enterprise-Agentic-AI-Adoption/default.aspx","2026-05-27","high","Counterparty's own press release."),
("Delta Air Lines signed a multi-year agreement to begin installing Amazon Leo satellite in-flight Wi-Fi on an initial 500 aircraft from 2028, with no deal value disclosed.",
 "partnership:other","external",AA+"amazon-leo/amazon-leo-delta-in-flight-wifi-2028","2026-03-31","high","Second airline after JetBlue."),
("JetBlue became the first airline to sign for Project Kuiper (now Amazon Leo) in-flight Wi-Fi on select aircraft from 2027, and Amazon agreed to add Kuiper connectivity to the Airbus aircraft catalog; no financial terms were disclosed.",
 "partnership:other","external",AA+"innovation-at-amazon/jetblue-amazon-project-kuiper-in-flight-wifi-partnership","2025-09-04","high",""),
("Amazon announced it will invest more than $35 billion across its India businesses through 2030, aiming to bring AI tools to 15 million small businesses and to raise cumulative ecommerce exports enabled from India to $80 billion.",
 "investment:retail","external",AA+"company-news/amazon-35-billion-india-investment","2025-12-10","high","India: commitment announced at Smbhav Summit, New Delhi; page byline 2025-12-09."),
# gap signals
("Inference: Amazon is betting heavily on cheaper, faster inference on its own chips (Trainium, Graviton), so tools that port, benchmark or optimise models for Trainium/Neuron address a gap Amazon is paying to close.",
 "gap_signal:ai","external",AA+"company-news/amazon-decart-ai-optimization","2026-11-23","medium","Inference: from DL-001; DL-009; DL-011"),
("Inference: by funding both OpenAI and Anthropic and planning custom OpenAI models for its customer-facing apps alongside Nova, Amazon signals its own models alone do not cover its needs; multi-model routing, evaluation and governance on Bedrock is a valued problem area.",
 "gap_signal:ai","external","https://openai.com/index/amazon-partnership/","2026-02-27","medium","Inference: from DL-007; DL-009; DL-010; DL-012"),
("Inference: buying DuckLabs and landing Snowflake's Graviton and AI commitment point to a push for simpler, cheaper analytics on AWS; lightweight in-process analytics over S3 data is a gap Amazon is investing in.",
 "gap_signal:cloud","external",AA+"company-news/aws-ducklabs","2026-08-26","medium","Inference: from DL-002; DL-015"),
("Inference: the Rivr and Fauna purchases show Amazon investing in physical robots for the doorstep and the home, so the last step of delivery (driver to door) remains a costly gap in its logistics.",
 "gap_signal:logistics","internal","https://siliconangle.com/2026/03/20/amazon-acquires-last-mile-delivery-robot-startup-rivr/","2026-03-20","medium","Inference: from DL-003; DL-004"),
("Inference: buying Bee, a conversation-summarising wearable, signals that Amazon's assistant lacks an always-with-you, out-of-home capture layer; personal memory and reminder features beyond the Echo are a gap.",
 "gap_signal:assistants","external","https://www.nbcnewyork.com/news/business/money-report/amazon-to-buy-ai-company-bee-that-makes-wearable-listening-device/6344399/","2025-07-22","low","Inference: from DL-005"),
("Inference: Amazon's India plan ties growth to AI tools for small sellers and cross-border exports, so seller-side AI (listing, compliance, export paperwork) for Indian SMBs is a problem Amazon says it will fund.",
 "gap_signal:retail","external",AA+"company-news/amazon-35-billion-india-investment","2025-12-10","medium","Inference: from DL-018. India: seller and export focus."),
("Inference: Amazon Leo is still signing anchor customers (two airlines, Airbus catalog) with service years away, so enterprise use cases and customer applications for Leo connectivity remain an open gap.",
 "gap_signal:other","external",AA+"amazon-leo/amazon-leo-delta-in-flight-wifi-2028","2026-03-31","low","Inference: from DL-016; DL-017"),
("Inference: Amazon's big money in the window went into minority AI stakes and compute deals, not large acquisitions (2025 acquisitions were immaterial), so AI capacity and model access, not buying products, is its main strategic bet.",
 "gap_signal:other","n/a",Q3,"2026-10-30","medium","Inference: from DL-006; DL-008; DL-010; DL-014"),
]
with open("evidence/workspace/deals/findings.jsonl","w",encoding="utf-8") as f:
    for i,r in enumerate(rows,1):
        f.write(json.dumps(dict(zip(["id","claim","category","internal_or_external","evidence_url","source_date","confidence","notes"],[f"DL-{i:03d}",*r])),ensure_ascii=False)+"\n")
print(len(rows))
