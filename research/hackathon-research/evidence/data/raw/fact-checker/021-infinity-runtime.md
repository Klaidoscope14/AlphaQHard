url: https://aws.amazon.com/blogs/opensource/introducing-infinity-a-runtime-for-extreme-agent-concurrency/
fetched_at: 2026-12-11T15:19:44Z
tool: Playwright

2026-10-23. "Most agent harnesses run the agent loop as a sequence of blocking steps ... While the agent waits, it holds a process and its memory". "When an agent calls a tool, Infinity dispatches the call, saves the conversation, and suspends the agent." "we can fit 75,000 concurrent agents in the 8 GB of a Raspberry Pi 5." Released under Apache 2.0 as part of the Hydro project (AWS and UC Berkeley).
