url: https://github.com/VividhDesign/dhuaan
fetched_at: 2026-12-11T14:45:57Z
tool: WebFetch

Dhuaan README. "A weather forecast for smoke." Forecasts when farm-fire smoke reaches an area up to 36 hours ahead; alerts in Hindi or English. Users: parents, schools (6:30 AM indoor/outdoor call), residents, officials, crop-residue machinery dispatch.
AWS: Amazon Location Service, Amplify Hosting, CloudFront (optional), CloudWatch, DynamoDB, EventBridge Scheduler, API Gateway (HTTP API), Polly, Bedrock, Lambda (Python 3.12 arm64), Step Functions, S3, SNS, SSM Parameter Store.
OSS: AWS SAM CLI, Powertools for AWS Lambda (Python), numpy, pytest, React.
Deploy: sam deploy; engine and tests run locally without AWS. Live app + replay of 31 Oct 2025.
Labelled limits: Smoke Index is relative, not PM2.5/AQI; Polly and Bedrock enabled only once account verification finishes; one day's replay is not proof of accuracy.
No demo video link in README.
