url: https://www.youtube.com/watch?v=a3SxZHvIkCo
fetched_at: 2026-12-11T14:48:01Z
tool: playwright

title "Beacon Night Shift — the on-call agent that fixes the 3 AM page with your voice"; lengthSeconds 203; author Prashant Thakur; publishDate 2026-09-20.
Description: "Beacon Night Shift is an on-call agent for AWS. A CloudWatch alarm fires, Beacon finds the root cause on Amazon Bedrock (Nova 2 Lite) and the CloudTrail change behind it, you talk to it in the browser, it proposes one allowlisted fix, dry-runs it under a locked-down role, and applies it only when you say "approve fix one". A Step Functions loop refuses to say "recovered" until CloudWatch agrees."
"Built solo in one weekend for the AWS First Commit hackathon (Bharat Builds Tour, 17–20 Sep 2026)."
Chapters: 0:00 Cold open: 3 AM; 0:05 The on-call problem; 0:13 Four questions; 0:21 The repeat page; 0:28 3 AM IST; 0:37 Beacon Night Shift; 0:45 How triage works (Bedrock); 0:55 Evidence before the model; 1:07 The Night Board; 1:12 Beacon briefs you; 1:19 Can you fix it? (dry run); 1:29 Approve fix one -> verified; 1:44 Sleep Contract; 1:56 The second night: nobody woken; 2:06 Safety model; 2:23 Built on AWS, end to end; 2:42 The real account; 2:47 Production notes; 2:56 Build It: no AWS account; 3:04 What I learned.
"Honest note: the demo section (1:07–2:06) is the product running in local mode against moto with the model scripted, because the hackathon AWS account is still under AWS's new-account verification, which blocks Bedrock model access. The deployment section (2:42) shows the real account: all four stacks, the real alarm firing, and the remediator role's dry run passing."
