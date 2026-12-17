# Review pack

The research run is finished. This pack is for the team to read and discuss. It does not choose an idea, and it is not a build plan.

Assumption mapping was applied to the panel's top three (Address Minion I16, Right Item Check I08, Honest ETA I07). The decision it supports is the team's own choice after this reading. An assumption here is a testable claim the idea needs, not a verdict. Tags: `[RESEARCH]` for a claim grounded in the pack, `[AI-SUGGESTED, VALIDATE THIS]` for a claim added in this mapping.

## Reading order

About 20 minutes. Minutes are words divided by 200.

1. `reading/opportunities.md` — the six ranked ideas, a paragraph on each of the panel's top three, and the disagreement summary (~9 min)
2. `evidence/workspace/panel/scoreboard.csv` — all ten shortlisted ideas with totals, means and disagreement flags (~1 min)
3. `evidence/workspace/panel/disagreements.md` — Token Meter (I03) and Review Minion (I14), the ideas whose overall scores spread by 3 or more (~1 min)
4. `evidence/workspace/winners/winners_playbook.md` — what these judges have rewarded before (~3 min)
5. Dossier sections the top ideas rest on: `reading/amazon_dossier.md#Products`, `reading/amazon_dossier.md#Engineering blogs`, `reading/amazon_dossier.md#Deals`, `reading/amazon_dossier.md#Competitors`, `reading/amazon_dossier.md#Struggle map` (~7 min)

Stock and Capex are in the same dossier if the team wants the financial context. They are not needed to discuss the top three.

## Open questions for the team

High-importance, weak-evidence assumptions (test these first). Evidence is named only where the pack has it. Zero of the judge's 60 score rows say `no calibration evidence`, so calibration is not the weak spot.

| Assumption | Idea | Risk | Evidence | Kill condition |
|---|---|---|---|---|
| Hindi landmark rewrite and a one-tap confirm are still open after the Stores address agent and the announced India Driver app navigation | I16 | Desirable | EB-028 is one talk: address-type classification and a 74.4% defect cut, not Hindi rewriting. PM-053 announces navigation work. The open slice is an inference | If that navigation work already structures landmark addresses, do not demo a copy of it |
| An associate can finish a doorstep photo check in a few seconds on a high-value order | I08 | Usable | CA-012 ranks the complaint. No observed handover time | If the team cannot show it that fast on a curated set, drop the vision step |
| Winter disruption is Amazon's problem to own, not only the market's | I07 | Desirable | CA-016 names Amazon's delivery partners on the Christmas 2025 strike. CA-019's labour-ministry line does not name Amazon | If the only Amazon-named fact the team will defend is that partner mention, pitch a market problem and label the signals as simulated |
| A small seller (P3) would use a token meter this winter | I03 | Viable | User score 2 says the pain is a developer's. PM-003: Bedrock Gateway already sets dollar limits, in preview | If the user is not a winter seller, take it off a winter shortlist |
| Customers will accept a doorstep photo and an address question | I08, I16 | Ethical | None | If the demo cannot show consent, cut the capture |

1. Address Minion (I16): is the Hindi landmark rewrite and the one-tap confirm still an open slice after EB-028 and PM-053, or has Amazon India already announced it? `[RESEARCH]`
2. Right Item Check (I08): will an associate actually add a photo check at the door during a festive or wedding handover, and can the team show that check in a few seconds? The complaint ranking is measured; the timing is not. `[RESEARCH]`
3. Honest ETA (I07): which Amazon-named fact will the team defend, given that four of five panelists put it in their Top 3 while the disruption evidence is mostly about the market? `[RESEARCH]`
4. Token Meter (I03) split the panel (architect 5, user 2, spread 3). Is the user a small seller this winter, or a developer, and does Bedrock Gateway's preview already cover the demo? `[RESEARCH]`
5. Review Minion (I14) also split the panel (Amazon PM and architect 4, user 1, VC skeptic 2) and sits outside the top six. Does the team want a developer tool with no winter user in the discussion? `[RESEARCH]`
6. Insider notes are empty (`inputs/chirag_notes.md`; the struggle map says none yet). What does the team know that this pack does not — a feature already shipping, an account limit, a user the research missed — that would change the ranking? `[RESEARCH]`
7. For the doorstep photo and the address question, will the team show consent in the demo, or cut the capture? There is no evidence on customer acceptance. `[AI-SUGGESTED, VALIDATE THIS]`

## Template: inputs/chosen_idea.md

The team fills this in after its own discussion. Leave it blank until then.

```markdown
Chosen idea (blank until the team fills it in)

- Chosen idea, in the team's own words:
- Why this idea:
- What changed from the shortlist:
- User profile served:
- Must-have demo features:
- Out of scope:
- AWS services, by preference:
- Who owns what:
```
