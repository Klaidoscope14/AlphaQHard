url: https://github.com/harshendram/firstcommit-hack
fetched_at: 2026-12-11T14:44:56Z
tool: WebFetch

Suraksha README. "Family care for an aging parent — without watching her." Hardware-first AI companion for aging at home: Galaxy Watch, tablet voice in Hindi/Hinglish, long-term memory, family escalation.
Users: parent (watch + tablet), family (calm dashboard, notified only when something is wrong), optional guard/neighbour by consent.
AWS: Amplify Hosting, Cognito, API Gateway (HTTP API), Lambda, ECR, CDK, CloudFormation, Bedrock, Transcribe, Polly, DynamoDB, Step Functions, EventBridge, Secrets Manager, KMS, CloudWatch, CloudTrail, IAM.
OSS/components: Next.js, FastAPI, Cedar (ConsentGuard policy layer), Strands-style agent tools, Kotlin/Compose Wear OS app, Web Push.
Design rules: model handles language and judgement, code decides actions; Bedrock failures surface as errors, not silent fallbacks. Cedar checks consent before every tool call.
Deploy: scripts/deploy.ps1 runs tests, deploys CDK stack, seeds family accounts.
Team: Harshendra, Shashwath, Paccmann (3).
