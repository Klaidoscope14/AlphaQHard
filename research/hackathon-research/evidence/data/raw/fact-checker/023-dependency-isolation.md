url: https://builder.aws.com/content/3EuxuD6bWtQ6gEp9FaKQfd3Z2AM/using-dependency-isolation-to-contain-concurrency-overload
fetched_at: 2026-12-11T15:19:45Z
tool: WebFetch

Published Dec 1, 2022. "a latency increase in a dependency could still be a 10 times or 100 times increase in concurrency." "tuning timeouts and retry policies is unlikely to prevent services from running out of concurrency." "Thread pools are often configured with an upper bound". "limit the dependencies' concurrency separately by creating a different bulkhead for each dependency." Lambda worker manager limits threads waiting on placement service. "if we don't regularly test our dependency-isolation circuit breakers, then we should assume they don't work."
