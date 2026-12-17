# AlphaQHard: AI agent cost monitoring and optimisation

Built for Winter Hacks (WeMakeDevs × AWS Builder Center), 17–20 Dec 2026.

Our **proxy** (a Layer 7 AI gateway) runs in the customer's own AWS account. Their AI apps point at it by changing one setting, in any language. Every AI call is counted, checked against the customer's rules and, when they choose, switched to a cheaper model, held or stopped. Our platform turns that into a live cost dashboard, alerts, AI explanations and savings advice.

- Product requirements: [docs/PRD.md](docs/PRD.md)
- Architecture diagrams (Mermaid): [docs/architecture/](docs/architecture/), start with `00-overview.mmd`
- Market research: [docs/market-research.md](docs/market-research.md)

## Layout

| Folder | What | Language |
|---|---|---|
| `proxy/` | The AI gateway | Rust |
| `services/rust/` | Ingestion, Cost, Limit, Detection | Rust |
| `services/go/` | Notification, Control, Optimisation, Account | Go |
| `ai/` | Root cause and recommendation agents | Python (uv) |
| `dashboard/` | Web dashboard | Next.js + TypeScript |
| `infra/` | AWS infrastructure (PlatformStack, CustomerStack) | AWS CDK in Go |
| `samples/` | Test apps that call AI through the proxy | Python, Java |
| `research/` | Earlier research, kept for reference | |

## Getting started

Needs Rust, Go, Node.js, uv, Docker, AWS CDK CLI.

```bash
make help        # list tasks
make build       # build everything
make dev-up      # start LocalStack (fake AWS) locally
make hive-test   # one test call to Hive (put HIVE_API_KEY in .env first)
```

Copy `.env.example` to `.env` for secrets. `.env` is never committed.
