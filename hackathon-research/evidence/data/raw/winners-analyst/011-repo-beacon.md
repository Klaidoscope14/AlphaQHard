url: https://github.com/Prashant-thakur77/Beacon
fetched_at: 2026-12-11T14:44:56Z
tool: WebFetch

Beacon README. "Voice on-call agent for AWS: fixes the 3 AM page on your spoken word, verifies it, and ends the night with a pull request."
Target user: "A backend engineer on a team of one to five, running production on AWS for users in another time zone."
AWS: Bedrock (Nova 2 Lite, Nova 2 Multimodal Embeddings), Step Functions, CloudTrail, EventBridge, Transcribe, Polly, Lambda, DynamoDB, SNS, S3, CloudFront, CloudWatch, EC2, ECS, RDS, IAM.
OSS: Strands Agents SDK (AWS open source), Powertools for AWS Lambda (AWS open source), Cordon (Apache-2.0), Vite, React, moto (local mode).
Also AssemblyAI Voice Agent API (commercial).
Architecture: model decides whether to call a tool, code decides whether allowed. Step Functions loop DryRun, RequireApproval, Execute, Wait, Verify. Remediator role holds only three allowlisted write actions.
Deploy: local mode with no AWS account (make setup; make local) and full AWS deploy via make targets; GitHub Actions Deploy workflow.
README film "Film (4:48)" at releases/download/v0.6.0/Beacon-AssemblyAI.mp4 (separate from 3-min submission video).
