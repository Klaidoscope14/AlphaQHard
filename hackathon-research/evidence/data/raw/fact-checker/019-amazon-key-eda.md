url: https://aws.amazon.com/blogs/architecture/mastering-millisecond-latency-and-millions-of-events-the-event-driven-architecture-behind-the-amazon-key-suite/
fetched_at: 2026-12-11T15:19:43Z
tool: Playwright

time 2026-02-04. "an issue in Service-A triggered a cascade of failures across many upstream services, with increased timeouts leading to retry attempts and ultimately resulting in service deadlocks. ... problems with a single device vendor ... caused widespread degradation across multiple system services."
"Our old event management infrastructure lacked explicit schema definitions" ... "The design made it almost impossible to implement backward-incompatible changes" ... "Without a repository for schema management, team-to-team collaboration for schema modifications ... became challenging" ... "attempts were made to reduce coupling through SNS/SQS pairs between services, these solutions were implemented on an ad-hoc basis"
"While EventBridge provides developers with tools to implement validation using external solutions or custom application code, it currently does not include native schema validation capabilities." Evaluated centralized vs client-side validation.
"Our team built three key components: a schema repository ..., a client library that handles schema validation ..., and an infrastructure library"
"Built a decoupled event system processing 2000 events/second with 99.99% success rate"; "consistent 80ms p90 latency"; "New event onboarding ... now takes four hours, down from 48 hours"; "Publisher/subscriber integration completed in eight hours, previously took 40 hours".
