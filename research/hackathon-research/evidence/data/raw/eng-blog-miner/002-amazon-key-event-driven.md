url: https://aws.amazon.com/blogs/architecture/mastering-millisecond-latency-and-millions-of-events-the-event-driven-architecture-behind-the-amazon-key-suite
fetched_at: 2026-12-11T14:42:34Z
tool: playwright

by Ali Ufuk Yucel, Karan Jaswani, Avinash Kolluri, and Michael Gasch on 04 FEB 2026.
(WebFetch returned navigation only; Playwright used.)
'Our legacy architecture faced significant challenges stemming from its tightly coupled design...An incident highlighted this vulnerability when an issue in Service-A triggered a cascade of failures across many upstream services, with increased timeouts leading to retry attempts and ultimately resulting in service deadlocks. System fragility was further demonstrated when problems with a single device vendor ... caused widespread degradation across multiple system services.'
Loose Event Schemas: 'lacked explicit schema definitions and employed a loosely-typed data architecture ... The design made it almost impossible to implement backward-incompatible changes ... Without a repository for schema management, team-to-team collaboration for schema modifications ... became challenging.'
Routing: 'event routing logic was manually managed ... parallel publishing to multiple subscribers, required significant custom development ... SNS/SQS pairs ... implemented on an ad-hoc basis'.
'While EventBridge provides developers with tools to implement validation using external solutions or custom application code, it currently does not include native schema validation capabilities.'
Built: 'a schema repository serving as the single source of truth for event definitions, a client library that handles schema validation ..., and an infrastructure library offering reusable components for subscriber integration.'
Results: 'processing 2000 events/second with 99.99% success rate'; '80ms p90 latency ... across 14M subscriber calls'; 'Reduced service integration time for new use cases from five days to one day (80% improvement)'; 'New event onboarding ... now takes four hours, down from 48 hours'; 'Publisher/subscriber integration completed in eight hours, previously took 40 hours'; 'Standardized client library addressed 90% of common integration errors'.
