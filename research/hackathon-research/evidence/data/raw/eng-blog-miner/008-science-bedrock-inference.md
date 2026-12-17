url: https://www.amazon.science/publications/taming-inference-workloads-at-global-scale-foundation-model-serving-in-amazon-bedrock
fetched_at: 2026-12-11T14:43:40Z
tool: WebFetch

Taming inference workloads at global scale: Foundation model serving in Amazon Bedrock. Raichura, Perianayagam, Pokkunuri, Jain. SOSP 2026 (page gives year 2026; SOSP 2026 held Sep 29-Oct 2, 2026 per sigops.org).
'Foundation model (FM) inference platforms must manage scarce accelerator capacity distributed unevenly across regions.' requests 'whose token consumption varies widely and may be revealed progressively during generation.' 'sharing capacity across workloads with different latency and throughput objectives.' 'serves millions of inference requests per minute across more than 30 regions.' Workload Management System (WLM): admission control, traffic classification, cross-region routing, request scheduling, orchestration; 'bounded inconsistency with defense in depth over synchronous global coordination'.
