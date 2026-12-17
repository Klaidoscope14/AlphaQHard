url: https://github.com/varad-oss/wristheat
fetched_at: 2026-12-11T14:45:23Z
tool: WebFetch

WristHeat README. "Heat strain for every wearer, not one number for everyone." Heat-strain early warning on AWS, built for AWS Environmental Hacks 2026; "research prototype, not a medical device".
Users: solo (runners, hikers, lone workers at /me); group (coaches, PE teachers, drill instructors, site supervisors at /console).
AWS: Cognito, API Gateway (HTTP API), Lambda (Python 3.12 arm64), DynamoDB, Step Functions, EventBridge Scheduler, Polly (neural Kajal, en-IN + hi-IN), SNS, Bedrock (Converse, Nova Lite), S3, CloudFront, Secrets Manager, CloudWatch, X-Ray, AWS CDK/CloudFormation.
CloudFront blocked on new account -> dashboard via API Gateway + Lambda. Bedrock pending verification -> reports use a labelled template fallback.
OSS: React, Vite, Kotlin/Compose Wear OS, pytest, vitest, uv, AWS CDK, Powertools for AWS Lambda. MIT; CREDITS.md.
Hardware: Samsung Galaxy Watch5 Pro, heart rate every 5 seconds; labelled simulator.
Deploy: bash scripts/deploy.sh; make test; scripts/smoke.py.
Demo: https://youtu.be/km2n0f3IRJk (length not stated).
