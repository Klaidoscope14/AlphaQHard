# Opportunities: the top six ideas from the panel

These are the six highest-ranked shortlisted ideas on the panel scoreboard (`evidence/workspace/panel/scoreboard.csv`), in rank order. Rank is by total, then mean overall score, then Top 3 votes. "Total" is 15 criterion scores with a maximum of 75; "overall" scores run from 1 to 5. This is input for the team's choice, not the choice. Finding ids point to `evidence/workspace/<agent>/findings.jsonl`; S-numbers point to `evidence/workspace/struggle_map.md`.

## O1 — Address Minion: fixing unstructured Indian addresses before dispatch (I16)

- Product: Amazon Driver app and address pipeline
- Internal or external: internal (the delivery network); customers see the one-tap address question
- Problem: Free-text Indian addresses ("near the temple, 2nd gali") cause failed first delivery attempts, and a missed turn costs more on fog nights (S10).
- Evidence: Amazon Stores said an address-correction agent cut first-time delivery defects by 74.4% after it saw more address defects than it wanted (EB-028). Amazon India is working on Driver app navigation for unstructured addresses (PM-053). Amazon's robot purchases point at the doorstep as a costly gap (DL-022).
- Amazon already addressing: Yes, partly. The Stores address agent (EB-028) and the planned India Driver app navigation work (PM-053). The open slice is Hindi landmark directions and a pre-dispatch customer question for India.
- Profile: P4, the delivery associate on fog-season night routes
- AWS stack: Bedrock, Amazon Location Service geocoding, Lambda, SNS, DynamoDB, Polly. Risky parts: geocoder quality on landmark addresses, and the addresses are synthetic.
- Panel scores: total 57; overall judge 5, Amazon PM 3, AWS architect 4, VC skeptic 4, user 4; in 3 of 5 Top 3 lists.
- Strongest objection: Amazon already built an address agent with a large defect reduction on real data, and a hackathon team can only show synthetic addresses.
- Answer: Frame it as the India extension of a proven internal pattern, not a new invention. The judge rewards improving an existing Amazon product. Show the Hindi landmark rewrite and the customer's one-tap confirm on realistic synthetic addresses, and say plainly that the data is synthetic.

## O2 — Right Item Check: doorstep verification for festive and wedding orders (I08)

- Product: Amazon.in returns and delivery
- Internal or external: external (customers and delivery associates)
- Problem: Wrong-product and non-delivery complaints top India's e-commerce grievances, and wrong-product complaints rose during festive sales (S09).
- Evidence: Non-delivery and wrong-product delivered are the top two complaint categories on India's National Consumer Helpline (CA-012), and Amazon drew a large share of those complaints (CA-011). Wrong-product complaints rose during a festive sale (CA-014). A verification and instant-resolution assistant could set Amazon apart (CA-032).
- Amazon already addressing: No launch found aimed at doorstep item checks for India.
- Profile: P2, the wedding-season family shopper
- AWS stack: Bedrock vision or Rekognition, S3, Step Functions, Lambda, DynamoDB. Risky parts: photo-match accuracy, and there is no real listing catalogue.
- Panel scores: total 57; overall judge 4, Amazon PM 4, AWS architect 4, VC skeptic 3, user 3; in 3 of 5 Top 3 lists.
- Strongest objection: The festive complaint figure comes from an aggregator and compares against a mixed baseline, and photographing items at the door adds handover time that couriers will resist.
- Answer: Use the helpline category ranking (CA-012) as the headline problem rather than the aggregator's festive figure. Limit the check to high-value festive or wedding orders, so it adds seconds only where a wrong item is costly.

## O3 — Honest ETA: disruption-aware delivery promises for Amazon Now (I07)

- Product: Amazon Now
- Internal or external: external (shoppers)
- Problem: On fog, strike and New Year's Eve nights, quick-commerce orders were delayed or cancelled across platforms, and the government pushed back on 10-minute promises (S07).
- Evidence: Delivery workers, including Amazon's, struck on Christmas Day 2025 (CA-015, CA-016). The labour ministry asked platforms to drop 10-minute promises, yet sub-10-minute ETAs were still shown (CA-019). Delhi fog disrupted travel (CA-020). Amazon Now is a small, late entrant (CA-007), and a disruption-aware delivery layer is an open idea (CA-030).
- Amazon already addressing: Amazon is expanding Amazon Now capacity (PM-054). No disruption-aware promise feature was found.
- Profile: P1, the winter-night quick-commerce shopper in Delhi-NCR
- AWS stack: Lambda, EventBridge, DynamoDB, SNS, Amplify, optional Bedrock explainer. Risky parts: the ETA model is synthetic, and the weather and strike signals are mocked.
- Panel scores: total 54; overall judge 4, Amazon PM 3, AWS architect 4, VC skeptic 3, user 4; in 4 of 5 Top 3 lists, the most of any idea.
- Strongest objection: The Amazon-specific disruption evidence is thin. One source reports record platform orders on New Year's Eve and does not tie Amazon to the strike.
- Answer: Lean on the evidence that does name Amazon's delivery partners (CA-016) and on the regulator's push against 10-minute promises (CA-019). Pitch honest promises as a trust feature that a late entrant can own, and say the signals in the demo are simulated.

## O4 — Fog Route: fog-safe routing and rest prompts for delivery associates (I19)

- Product: Amazon Driver app
- Internal or external: internal (delivery associates)
- Problem: Dense fog disrupts travel across Delhi on the same nights demand peaks, and workers are pushed by tight delivery targets (S07).
- Evidence: Fog cancelled and delayed flights and trains around Delhi (CA-020, CA-021). Striking workers demanded an end to tight delivery targets (CA-018). Amazon India disclosed AI alerts for unsafe driving and rest breaks (PM-052) and Driver app navigation work (PM-053).
- Amazon already addressing: Yes, announced. Amazon India's rest-break prompts, unsafe-driving alerts and navigation work (PM-052, PM-053) cover much of the core. The open slice is fog-specific re-sequencing and automatic ETA widening.
- Profile: P4, the delivery associate on fog-season night routes
- AWS stack: Amazon Location Service, Lambda, EventBridge, Polly, DynamoDB. Risky parts: Location Service feature availability in the Mumbai region is unconfirmed, and the map UI takes time.
- Panel scores: total 53; overall judge 4, Amazon PM 3, AWS architect 4, VC skeptic 3, user 4; in 1 of 5 Top 3 lists.
- Strongest objection: Amazon India already plans rest-break prompts, unsafe-driving alerts and better navigation, and the fog evidence covers flights and trains, not roads.
- Answer: Position it as the fog mode for Amazon's announced safety features rather than a rival to them. Be honest that the road-fog link is an inference from flight and train data.

## O5 — Shaadi Deadline: wedding-date-aware ordering on Amazon.in (I09)

- Product: Amazon.in Shopping app
- Internal or external: external (shoppers)
- Problem: Wedding shoppers have fixed dates, yet non-delivery is the top complaint category and Amazon is small in festive fashion (S08, S09).
- Evidence: Non-delivery leads India's e-commerce complaint categories (CA-012), and Amazon drew a large share of complaints (CA-011). Amazon had a small share of festive fashion orders (CA-010).
- Amazon already addressing: No wedding-date feature found.
- Profile: P2, the wedding-season family shopper
- AWS stack: Lambda, DynamoDB, EventBridge Scheduler, SNS, Amplify. Risky parts: delivery estimates are mocked, and the AWS depth is thin.
- Panel scores: total 52; overall judge 3, Amazon PM 3, AWS architect 3, VC skeptic 3, user 4; in 1 of 5 Top 3 lists. Its target profile gave it the highest would-use score on the board (5).
- Strongest objection: It is a delivery-date badge with a wedding label, and the wedding-season demand evidence is a hypothesis.
- Answer: Add depth through the backup-size suggestion and reorder cut-off, which use real event scheduling, and present the wedding-season need as an assumption to test, not a finding.

## O6 — Token Meter: real-time agent spend guardrail (I03)

- Product: Amazon Bedrock AgentCore
- Internal or external: external (AWS developers and small sellers' AI helpers)
- Problem: Agent token costs spike unnoticed because billing data lags by hours (S04).
- Evidence: AWS says token cost is hard to control and spikes go unnoticed because billing can take hours to update (EB-017). The AgentCore harness is generally available (PM-013).
- Amazon already addressing: Yes. Bedrock Gateway sets dollar limits per user, group or role and routes across models, in gated preview (PM-003). The open slice is per-run attribution and an in-code meter.
- Profile: P3, the small Indian seller
- AWS stack: Bedrock, AgentCore Observability, Lambda, DynamoDB, CloudWatch alarms, SNS. Risky parts: CloudWatch metric lag, so the meter is kept in code as well, and the budget features are in preview.
- Panel scores: total 52; overall judge 3, Amazon PM 3, AWS architect 5, VC skeptic 3, user 2; in 1 of 5 Top 3 lists.
- Strongest objection: Bedrock Gateway already offers per-user dollar limits and smart routing in preview, so Amazon is shipping the core feature natively.
- Answer: Narrow it to per-run, per-task attribution and a live demo of a seller bot hitting its cap, which Gateway's limits do not show. Otherwise treat it as a weaker pick.

## Top 3

**Address Minion (I16).** It ranks first: it ties on total with Right Item Check, and has the higher mean overall score and the judge's only 5. Its evidence is the strongest on the board, with a measured defect cut from an Amazon agent (EB-028). Its weakness is that Amazon has already built the core pattern, so the pitch must be the India extension.

**Right Item Check (I08).** It has the same total. Every panelist scored it 3 or 4 overall, and the complaint data behind it is the clearest verified problem with no Amazon launch aimed at it (CA-012). The risk is the courier handover time, and a vision check that must work in a live demo.

**Honest ETA (I07).** Four of five panelists put it in their Top 3, the most of any idea, and it fits the winter theme most directly. Its evidence ties the disruption to the market, not clearly to Amazon, so the demo signals must be labelled as simulated.

## Panel disagreements

Two ideas had overall scores 3 or more points apart (details in `evidence/workspace/panel/disagreements.md`):

- **Token Meter (I03):** the AWS architect gave 5 for a clean AWS-native build. The user panelist gave 2, saying it serves developers rather than a seller's day job. The judge and VC skeptic gave 3 because Bedrock Gateway's preview covers the core.
- **Review Minion (I14), not in the top six:** the Amazon PM and the architect gave 4 for fit with Amazon's agent strategy. The user panelist gave 1, and the VC skeptic gave 2 for a crowded category with no winter user.
