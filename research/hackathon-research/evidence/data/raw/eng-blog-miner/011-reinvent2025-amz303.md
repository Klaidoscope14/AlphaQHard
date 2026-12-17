url: https://dev.to/kazuya_dev/aws-reinvent-2025-unleashing-generative-ai-for-amazon-ads-at-scale-amz303-2i0k
fetched_at: 2026-12-11T14:43:40Z
tool: WebFetch

Post Dec 5 2025. Amazon Ads sponsored advertising. 'Many of the use cases require us to respond within seven seconds.' 'We all know GPUs are expensive, and sometimes you may also face GPU supply chain constraints.' 'this workload can translate to something that is ten times bigger than the common consumer language model'. Internal LLM inference service on ECS managing over 10,000 GPUs; model router and job scheduler; hardware faults occur daily at that scale; monitoring flags degraded GPU instances. KV-aware routing 20-40% lower latency; disaggregated inference up to 50% higher throughput.
