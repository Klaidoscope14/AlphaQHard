url: https://builder.aws.com/content/3EuxuD6bWtQ6gEp9FaKQfd3Z2AM/using-dependency-isolation-to-contain-concurrency-overload
fetched_at: 2026-12-11T14:43:10Z
tool: WebFetch

Builders' Library. Author David (Yanacek). Published December 1, 2022.
'when a dependency slows down, it can cause a server to breach its limits.' 'increased latency in a dependency can result in thread pools filling up.' 'a latency increase in a dependency could still be a 10 times or 100 times increase in concurrency'. Practices: concurrency limiter; bulkheads per API/dependency; Lambda worker manager caps threads waiting on the placement service; EC2 control plane concurrency and thread pool isolation; deploy breakers instrumentation-only first; 'if we don't regularly test our dependency-isolation circuit breakers, then we should assume they don't work.'
