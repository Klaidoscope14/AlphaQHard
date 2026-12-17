# Winners playbook

N = 16 rows in `projects.csv` (12 from Bharat Builds Tour events 01 and 02, 4 from AWS 10,000 AIdeas). Counts come from `findings.jsonl`.

## Recurring patterns

- P1. A named user, often in a real Indian place: an aging parent, a one-to-five-person backend team, residents of Jodhpur, parents in Delhi, Dongri in Mumbai, ASHA volunteers in Kanpur. (8/16)
- P2. AWS is the engine, not the host. Bedrock, Step Functions, Lambda and DynamoDB do the product's real work. (9/16)
- P3. Infrastructure as code with a one-command deploy (CDK, SAM or CloudFormation). (7/16)
- P4. Voice or Indian-language output: Polly, Transcribe, Hindi or Hinglish. (7/16)
- P5. Honest labelling of what is simulated, a fallback or not yet live, in the README or on screen. (6/16)
- P6. AWS open-source tools: Strands Agents SDK, Powertools for AWS Lambda, CDK or SAM. (6/16)
- P7. The model proposes and code decides, with Cedar consent checks, allowlisted actions and resident-only case closure. (3/16)
- P8. A physical device: a smartwatch or a sensor testbench. (3/16)

The mechanism behind these: judges see only a video and a repo. Winners make it obvious who is helped, show AWS doing the hard part, and are honest about what is real.

## Winners vs honorable mentions

At Bharat Builds Tour events, 5 of 6 prize or track winners had AWS as core, against 3 of 6 runner-ups. The only runner-up coded `token`, Magpie, also stated no target user. CampusEvac won Best UI with only hosting evidence (its repo returned 404), so design can win a prize on its own. The galleries give no reasons.

## How much AWS is enough

`aws_centrality` counts: core 9, supporting 6, token 1, none 0. Every Bharat Builds Tour winner whose repo was read used 15 or more AWS services. Four rows are coded `supporting` only from their hosting URL, and the three AIdeas rows only from the organiser's "Kiro and AWS Free Tier" line. "Enough" means a judge can see AWS make the product's main decision or do its main work.

## First 20 seconds of winning demos

I measured 4 winning videos by YouTube metadata: 182, 203, 170 and 174 seconds. Two had chapter lists and no transcript was readable, so this rests on 2 videos. Beacon opens with "Cold open: 3 AM", the problem and "Four questions", and shows the product at 0:37. JunkSnap opens on "The problem: waste dumps in Jodhpur" (0:00 to 0:18) and shows the product at 0:18. Both end with a "Built on AWS" section. Two of the 4 ran past the three-minute rule and still won.

## Why projects lose

From the organisers only:

- The repo history does not match the event dates, or work started before the event. The whole team is disqualified (https://www.wemakedevs.org/aws/rules).
- A feature that exists only in the write-up is not scored. AWS named only in the write-up does not count (same URL).
- "One feature that runs beats five that almost do" (https://www.wemakedevs.org/aws/winter).
- At AIdeas, entries 6 or more days late were rejected. Long videos and local-only prototypes were judged case by case (https://builder.aws.com/content/3ENRpw4hTbOO3ZzgckFPQ0b5snU/10000-aideas-what-we-learned).

## Rubric notes for judge-panelist

- R1. Give no "Built on AWS" credit unless the demo video shows AWS working; a write-up mention is not enough (https://www.wemakedevs.org/aws/rules).
- R2. Score idea and impact higher when the pitch names a specific user and why they need it this season (8/16).
- R3. Score AWS depth by whether AWS does the main work, not by how many services are listed (9/16).
- R4. Execution: one working flow beats many half-built features. Reward ideas whose core loop a team of 4 can finish in 4 days (https://www.wemakedevs.org/aws/winter).
- R5. Give credit for honestly labelled simulations and fallbacks, and mark down claims that are not shown working (6/16).
- R6. Reward reproducibility: IaC, one-command deploy, a live URL (7/16).
- R7. Design and usability: reward voice or Indian-language access where it fits the user (7/16).
- R8. Demo video: it must show what it does, who it is for and where AWS fits, within three minutes (https://www.wemakedevs.org/aws/first-commit).
