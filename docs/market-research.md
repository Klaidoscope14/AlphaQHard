# Amazon market research for Winter Hacks

Compiled 13 Dec 2026. Financial figures are from Amazon's Q3 2026 10-Q unless marked otherwise.

**How to read the evidence labels**

- **[Filing]** SEC filing or company financial release
- **[Company]** the company's own statement, not independently audited
- **[Press]** reported by media or an analyst
- **[Weak]** seen only in a search excerpt, or from a vendor with something to sell. Do not put it in the pitch without checking.

Claims I could not source were dropped. They are listed at the end.

## The short answer

1. **The money is going to AWS and AI.** AWS took 74% of Amazon's property and equipment additions over the last four quarters, and they more than doubled (+115%).
2. **AWS is also the best-performing business.** It is 23% of sales but 63% of operating income, and sales grew 39% in Q3.
3. **Rivals are growing faster.** Google Cloud grew 103% and Azure 48% in the same quarter. In Indian quick commerce, Blinkit had about 5 times Amazon Now's daily orders in August.
4. **Amazon's clearest customer-side problem in India is order trust**: items that never arrive or arrive wrong.
5. **Best-supported direction:** an AI agent on AWS that protects festive and wedding orders. This is my judgement from the evidence, not a proven demand. See "What to build".

## 1. What Amazon is working on now

| Area | Latest moves | Source |
|---|---|---|
| AI agents for business | Bedrock Gateway (spending limits, model routing), Greenlight (rules that keep agents in bounds), AWS Context, Kiro Crew, Claude Managed Agents: all around re:Invent, 30 Nov to 4 Dec 2026. Several are previews. | [Company] [re:Invent 2026](https://www.aboutamazon.com/news/aws/aws-re-invent-2026-ai-news-updates) |
| Own chips and model | Trainium3SR, six Graviton5 instance types, the Ergo open-weights model (1 Dec 2026) | [Company] same page |
| Consumer assistant | Alexa+ launched in India on 16 Sept 2026 in English, Hindi and Hinglish. Rufus became Alexa for Shopping in May 2026. | [Company] [Alexa+ India](https://www.aboutamazon.in/news/devices-and-alexa/alexa-plus-launch-india) |
| Sellers in India | Free AI Seller Assistant in English and Hinglish (15 June 2026), said to pre-fill up to 70% of listing work | [Company] [Amazon India](https://www.aboutamazon.in/news/small-business/amazon-seller-assistant-ai-tool-india) |
| Fast delivery in India | Amazon Now in 120 cities by October 2026 | [Company] [Amazon India](https://www.aboutamazon.in/news/retail/amazon-great-indian-festival-2026-top-brands-record-sales) |
| Satellites and robots | Amazon Leo, new Proteus, STARK and Vulcan robots, delivery smart glasses | [Company] [Robotics](https://www.aboutamazon.com/news/operations/amazon-europe-robotics-delivery-investment) |

**Pattern:** the common thread is AI agents. Amazon is adding them for developers, sellers, advertisers, shoppers and patients.

## 2. Deals, and what they say about direction

| Date | Deal | Value | Domain |
|---|---|---|---|
| Feb–Sept 2026 | Investment in OpenAI | $50.0B invested [Filing] | AI models |
| Feb 2026 | OpenAI's AWS agreement expanded | +$100B over 8 years [Company] [OpenAI](https://openai.com/index/amazon-partnership/) | Cloud and chips |
| Apr 2026 | Anthropic's commitment to AWS | Over $100B over 10 years [Company] [Amazon](https://www.aboutamazon.com/news/company-news/amazon-invests-additional-5-billion-anthropic-ai) | Cloud and chips |
| Apr 2026 | **Globalstar acquisition**, expected to close in 2027 | About $10.9B including debt at signing [Filing]. Media reported [$11.6B](https://siliconangle.com/2026/04/14/amazon-acquire-internet-satellite-operator-globalstar-11-6b/). | Satellites |
| May 2026 | Snowflake's commitment to AWS | $6B over 5 years [Company] [Snowflake](https://investors.snowflake.com/news/news-details/2026/Snowflake-Expands-AWS-Collaboration-with-6B-Commitment-to-Accelerate-Enterprise-Agentic-AI-Adoption/default.aspx) | Data and AI |
| Aug 2026 | DuckLabs (DuckDB) | Undisclosed [Company] [Amazon](https://www.aboutamazon.com/news/company-news/aws-ducklabs) | Analytics |
| Nov 2026 | Decart's optimisation technology and team | Undisclosed. [Some reports](https://www.tipranks.com/news/amazon-stock-amzn-rises-4-on-a-deal-to-acquire-ai-startup-decart-ai) say $7.5B [Press]. | Faster, cheaper AI |
| Dec 2026 | CrowdStrike and AWS | "Multi-billion-dollar", no figure [Company] [CrowdStrike](https://www.crowdstrike.com/en-us/press-releases/crowdstrike-expands-aws-relationship-to-secure-ai/) | AI security |
| Mar 2026 | Rivr and Fauna (robotics) | Undisclosed [Press] [Rivr](https://siliconangle.com/2026/03/20/amazon-acquires-last-mile-delivery-robot-startup-rivr/) | Doorstep and home robots |

In India, Amazon has pledged [more than $35B through 2030](https://www.aboutamazon.com/news/company-news/amazon-35-billion-india-investment), including AI tools for 15 million small businesses [Company].

**Direction, in order of money:** AI models and compute, then satellites, then data, security and robotics.

> **Correction to the existing research.** `hackathon-research` concludes that Amazon's big money went to AI stakes, "not large acquisitions" (finding DL-026). It missed Globalstar, which is in the same 10-Q it cites.

## 3. Where investment is rising fastest

Amazon reports investment by segment, not by department. This is the finest split it publishes.

**Additions to property and equipment, $B [Filing]**

| Segment | Oct 2024–Sept 2025 | Oct 2025–Sept 2026 | Growth | Q3 2026 vs Q3 2025 |
|---|---|---|---|---|
| **AWS** | 83.1 | **178.9** | **+115%** | +102% |
| International | 7.7 | 12.5 | +62% | +322% |
| North America | 32.8 | 48.7 | +49% | +68% |
| Corporate | 2.2 | 2.1 | −6% | +8% |

- AWS accounts for 82% of the total increase.
- International's +322% is one quarter from a small base ($1.4B to $6.1B), so AWS is still the real answer.
- Total cash capex is accelerating: $39.5B, $44.2B, $54.2B, then $77.3B over the last four quarters. Quarterly growth was 12%, 23%, then 43%.
- The cost is visible. Free cash flow over the last 12 months was [an outflow of $42.4B](https://aboutamazon.com/news/company-news/amazon-earnings-q3-2026-report).

## 4. What competitors do better, and where they are expanding

### Cloud and AI

| Quarter to Sept 2026 | Revenue | Growth | Source |
|---|---|---|---|
| **Google Cloud** | $30.7B | **+103%** | [Company] [Google](https://blog.google/company-news/inside-google/message-ceo/alphabet-earnings-q3-2026/), [9to5Google](https://9to5google.com/2026/10/28/alphabet-q3-2026-earnings/) |
| **Azure** | $33.2B | **+48%** | [Filing] [Microsoft](https://www.microsoft.com/en-us/investor/earnings/fy-2027-q1/press-release-webcast) |
| **AWS** | $46.0B | +39% | [Filing] |

- AWS is still the biggest, with [26% of the market](https://www.srgresearch.com/articles/cloud-market-growth-rate-surges-to-well-over-50-per-year-q3-revenues-reach-168-billion) against Microsoft's 19% and Google's 16% [Press].
- Google credits AI infrastructure and AI solutions for its growth.
- Contracted future work is close: AWS [$578B](https://www.aboutamazon.com/md/news/company-news/aws-growth-ai-demand-q3-2026-earnings), Google Cloud [about $561B](https://analyticsindiamag.com/ai-news/alphabet-revenue-jumps-25-as-google-cloud-doubles-search-growth-slows).

### Retail and quick commerce

| Rival | What it does better | Figure |
|---|---|---|
| **Blinkit** | Scale and profit | Order value +79.3%, 2,751 stores, adjusted EBITDA of ₹184 crore against a ₹156 crore loss a year earlier [Press] [CIOL](https://www.ciol.com/news/eternal-q2-profit-jumps-92-to-125-crore-blinkit-targets-5000-stores-by-fy28-12736267) |
| **Blinkit vs Amazon Now** | Daily orders, Aug 2026 | 3.4–3.6M vs 0.6–0.7M [Press] [Datum](https://india.entrepreneur.com/business-news/blinkit-leads-indias-qcom-space-as-average-daily-orders-shoot-up-report) |
| **Flipkart Minutes** | Small-city reach | 1,000 stores in 130 cities by June, about 90 of them tier 2 or 3 [Press] [Outlook](https://www.outlookbusiness.com/corporate/flipkart-minutes-hits-1000-stores-amid-deferred-ipo) |
| **Myntra** | Festive fashion | 40.4% of orders vs Amazon's 5.5% [Press] [Fynd report](https://www.businesstoday.in/latest/corporate/story/myntra-flipkart-lose-festive-fashion-market-share-as-rivals-gain-ground-566270-2026-11-06) |
| **Walmart** | US ad growth | +37% (includes acquired Vizio and Vibe revenue), vs Amazon's +10.9% worldwide [Press] [PPC Land](https://ppc.land/walmarts-global-ad-growth-drops-to-25-as-flipkarts-sale-slips-a-quarter/) |

**Amazon is catching up.** It says daily Amazon Now orders grew [18 times](https://www.fonearena.com/blog/496335/amazon-great-indian-festival-2026-growth-savings.html) during its 2026 festival [Company]. The gap with Blinkit may have narrowed since August, but I found no later independent count.

**Expansion:** Blinkit into smaller cities and about 5,000 stores by March 2028. Flipkart into quick commerce, in-app video and food delivery, though its food launch has [not happened yet](https://inc42.com/features/flipkarts-2026-the-year-that-triggered-the-reset/). Google and Microsoft into AI infrastructure and agent tools.

## 5. One-year stock analysis, and which business is doing well

**Share price, 10 Dec 2025 to 10 Dec 2026** (adjusted close; I recomputed this from the saved price data)

| Walmart | **Amazon** | Meta | Microsoft | Shopify | Alphabet |
|---|---|---|---|---|---|
| +11.0% | **+7.8%** | +0.2% | −7.0% | −13.2% | −14.8% |

**What moved Amazon**

- **31 July, +15.3%:** the day after Q2 results showed [AWS growing 37%](https://siliconangle.com/2026/07/30/amazons-stock-pops-roaring-cloud-growth-soaring-ai-demand/).
- **6 Feb, −5.6%:** the day after it announced [about $200B of 2026 spending](https://finance.yahoo.com/news/amazon-stock-falls-earnings-200-214541347.html).

A share price covers the whole company, so it cannot show which business is doing well. Alphabet makes the point: its shares fell while its cloud revenue doubled. The segment results do show it:

| Business [Filing] | Q3 2026 sales | Q3 growth | Growth, Jan–Sept |
|---|---|---|---|
| **AWS** | $46.0B | **+39.3%** | **+35.1%** |
| **Advertising** | $19.6B | +10.9% | **+19.8%** |
| Seller services | $46.5B | +9.4% | +13.0% |
| Subscriptions (Prime) | $14.0B | +11.4% | +12.8% |
| Online stores | $68.5B | +1.6% | +9.0% |
| Physical stores | $5.7B | +2.4% | +3.5% |

Use the January–September column for retail and ads. Prime Day moved mostly into Q2 this year, which makes Q3 look weaker.

**Profit:** AWS earned $17.8B of Amazon's $28.1B operating income (63%), at a 38.7% margin. North America's margin was 7.7% and International's 3.7%.

**Ranking:** AWS first, advertising second. Physical stores and online stores are slowest.

## 6. What the blogs show Amazon is lacking

### Inside Amazon

| Gap | Evidence |
|---|---|
| Not enough computing capacity | "We still have capacity constraints that yield unserved demand" [Company] [Jassy's letter, Apr 2026](https://www.aboutamazon.com/news/company-news/amazon-ceo-andy-jassy-2025-letter-to-shareholders) |
| AI agent costs are hard to see | AWS says cost spikes can go unnoticed because billing data can take hours [Company] [AWS blog, 7 Dec 2026](https://aws.amazon.com/blogs/opensource/introducing-agent-tokenomics-framework-govern-and-optimize-agentic-ai-costs-on-amazon-bedrock-agentcore/). **Partly fixed:** AWS's new AI cost budgets [update within minutes](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html) and can block Bedrock requests at a limit |
| Developers spend little time coding | About 30% of their time, in Amazon Stores [conference notes](https://dev.to/kazuya_dev/aws-reinvent-2025-accelerate-developer-productivity-with-amazons-generative-ai-approach-amz309-4noe) |
| Bad delivery addresses | An AI agent cut first-time delivery defects by 74.4% [conference notes](https://dev.to/kazuya_dev/aws-reinvent-2025-behind-the-curtain-how-amazons-ai-innovations-are-powered-by-aws-inv211-fda) |

### For customers

| Gap | Evidence |
|---|---|
| **Order trust in India** | 91,248 helpline complaints about Amazon in 2025, up from 53,334 in 2023. Across all platforms, non-delivery (15.6%) and wrong product (14.8%) lead. [Press] [ClickPost, citing helpline data](https://www.clickpost.ai/blog/ecommerce-consumer-complaints-statistics-india) |
| **Alexa+ in India is incomplete** | Restaurant booking, voice grocery orders through Amazon Now and more Indian languages were all listed as "soon" at launch [Company] [Amazon India](https://www.aboutamazon.in/news/devices-and-alexa/alexa-plus-launch-india) |

**Fairness check on complaints:** Flipkart had more (133,566), and nobody publishes complaints per order. The numbers show a large problem across Indian e-commerce. They do not prove that Amazon is worse than its rivals.

### What competitors' blogs show

| Competitor | What they published | Result |
|---|---|---|
| Walmart | Sparky shopping assistant | Users' orders are [about 35% larger](https://www.constellationr.com/insights/news/walmarts-sparky-ai-agent-increases-order-value) [Company]. Heavier shoppers may simply use it more. |
| Meesho | Vaani voice assistant, Hindi and English | 1.5M users and [22% higher conversion](https://www.siliconindia.com/news/startups/meesho-unveils-vaani-ai-voice-assistant-to-transform-ecommerce-nid-239907-cid-19.html) [Company], no method given |
| Microsoft | Speech model, 7 Dec 2026 | [103 languages](https://devblogs.microsoft.com/foundry/announcing-azure-ai-speech-llm-11-2026/), handles switching language mid-sentence [Company] |
| Shopify | Checkout built for AI agents, 1 Dec 2026 | [10.3 seconds vs 27.4](https://shopify.engineering/webmcp) for browser automation [Company] |

**Coverage gap:** the engineering blogs of Flipkart, Swiggy, Zepto, Zomato, Blinkit and Meesho blocked or timed out on automated reading. The Indian side of this section relies on press and company statements. Reading five or six posts by hand would close it.

## AWS flaws and losses (added 15 Dec 2026)

AWS as a whole is profitable ($48.6B operating income, Jan-Sept 2026 [Filing]). Amazon does not publish losses by AWS service. The figures below measure different things, so do not add them up.

| Flaw | What AWS or Amazon has admitted | Measurable cost | Who bears it |
|---|---|---|---|
| Not enough AI capacity | ["Capacity constraints that yield unserved demand"](https://www.aboutamazon.com/news/company-news/amazon-ceo-andy-jassy-2025-letter-to-shareholders) (Jassy, Apr 2026) | Tens of millions of dollars in lost or delayed sales, reportedly from a leaked 2025 document [Press, secondary copies only] [BI Japan](https://www.businessinsider.jp/article/amazon-ai-capacity-crunch-pushed-customers-to-rivals-google-anthropic-2025-11/) | AWS |
| Hardware ages faster | Some servers' useful life cut from six to five years, citing AI's pace | +$1.4B depreciation in 2025, mainly AWS [Filing, FY2025 10-K] | AWS |
| Cost of the build-out | Free cash flow fell from +$14.8B to -$42.4B in a year | Company-wide, not AWS alone [Filing] | Amazon |
| Outages from automation faults | ["No established operational recovery procedure"](https://aws.amazon.com/message/101925/) for part of the Oct 2025 outage | Insured losses of [$38M-$581M](https://www.insurancejournal.com/news/national/2025/10/27/845197.htm), most likely near the low end [Press, estimate] | Mostly customers |
| Support and status tools fail in outages | [2021](https://aws.amazon.com/message/12721/): "impairment to our monitoring systems delayed our understanding". Support cases were blocked again in 2023 and 2025. | Not disclosed | Customers |
| Hidden us-east-1 dependencies | Control planes for IAM, Route 53, CloudFront and others [sit in one region](https://docs.aws.amazon.com/whitepapers/latest/aws-fault-isolation-boundaries/global-services.html) | Not disclosed | Customers |
| Slow general billing data | Anomalies can take [up to 24 hours](https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html) to detect | 29% of cloud spend is wasted, [all providers](https://www.flexera.com/about-us/press-center/flexera-finds-cloud-value-is-rising-while-ai-waste-grows) [Press, survey] | Customers |
| AI tool permissions | Dec 2025 Cost Explorer outage was ["user error, specifically misconfigured access controls"](https://www.aboutamazon.com/news/aws/aws-service-outage-ai-bot-kiro). Press blamed the Kiro AI tool; Amazon disputes that. | Not disclosed | Both |

## What to build

The hackathon adds two limits: the project must be about **winter or the festive season**, and a small team must finish it in **four days**. Neither the brief nor the rules ask for an Amazon product improvement.

| Direction | Fits Amazon's investment | Evidence of a real problem | Winter fit | Main risk |
|---|---|---|---|---|
| **A. Festive and wedding order protection** | Good: AI agents on AWS | **Strongest**: helpline data | **Strong** | Photo checks must work reliably |
| **B. Hindi and regional voice helper for one winter task** | Good: agents, Alexa+ | Medium: Alexa+ gaps, rivals' moves | Depends on the task | A past winner, Suraksha, was also a Hindi voice companion |
| **C. Cost and safety controls for AI agents** | **Strongest** | Strong: AWS says so itself | **Weak** | Amazon launched Gateway and Greenlight this month |
| **D. Delivery promises for fog and strikes** | Medium | Medium | Strong | Close to "Fog Mode" on the list you ruled out, and I found no data on fog delaying deliveries |

### Recommendation: A

**The user:** someone buying for a family wedding, where a wrong or missing item cannot be replaced in time.

**The moment:** the parcel is at the door, and they have a minute to decide whether to accept it.

**The product:** an agent that compares the parcel with the order, says what looks wrong, and prepares the evidence and complaint if needed.

**Why the evidence supports it**

- Traders' body CAIT estimates [52 lakh weddings and ₹7.5 lakh crore of business](https://dailypioneer.com/business/52-lakh-weddings-to-drive-rs-75-lakh-crore-business-cait) between 21 Nov and 15 Dec 2026 [Press, estimate].
- Nearly [six in ten festive shoppers](https://www.businesstoday.in/india/story/online-festive-shopping-blues-6-in-10-consumers-stuck-with-wrong-or-defective-products-they-couldnt-return-during-diwali-500419-2025-10-31) reported trouble with returns or refunds at Diwali 2025, in a survey with over 56,000 responses [Press].
- It uses what Amazon is investing in: AI agents on AWS.

**What could prove it wrong**

- Amazon already offers Open Box Inspection, where you check the item before sharing the delivery code. Search excerpts suggest wrong-item claims are refused once you accept [Weak]. Read [Amazon's policy page](https://www.amazon.in/gp/help/customer/display.html?nodeId=GNHMSYW5BTFBTMEW) yourself, because I could not open it. If the policy is generous, this idea gets weaker.
- CAIT's season ends on 15 December, before the hackathon starts. Pitch it for later weddings and festive gifts too.
- I found no evidence that shoppers would use a separate tool at the door.

**Test it before 17 December:** ask 10 people who bought for a wedding or festival online this year two questions. What went wrong with an order? What did you do at the door? If fewer than about 4 describe a wrong, damaged or missing item, choose B instead. That cut-off is my rule of thumb.

## What I could not verify, and left out

- National fog crash and death figures. The sources I could open did not cover the country as a whole.
- Google Cloud's 36.2% margin: I found it in one secondary source only.
- A survey rating Amazon best for returns (79%). The pages would not open. If true, it weakens the case against Amazon specifically.
- Independent Alexa+ usage or complaint data for India.
- Seller return-fraud rates. I found only forum posts, a petition and vendor blogs.

Not investment advice.
