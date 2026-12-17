url: https://github.com/RakshitChaturvedi/FreshTrace
fetched_at: 2026-12-11T14:45:57Z
tool: WebFetch

FreshTrace README. "Real-Time Biochemical Food Spoilage Intelligence & Cold-Chain Predictive Platform." Implied users: logistics and cold-chain managers.
AWS: IoT Core, IoT Topic Rule, SQS, S3 (archive + static website), EC2 (t3.small), RDS (PostgreSQL), SNS, CloudWatch.
OSS: Python 3.12, FastAPI, Pydantic, SQLAlchemy, React 19, Vite 8; firmware PubSubClient, ArduinoJson, Adafruit BME280, Sensirion SGP41. Apache 2.0.
Deploy: deploy_aws_*.py scripts; live dashboard on S3 static website ap-south-1. Local mode "simulated telemetry".
Demo: https://www.youtube.com/watch?v=2fs2fxV5wJw, "3-minute pitch", chapter list runs to 3:10; includes "live hardware testbench demonstration".
