# UI/UX progress

Live status for the workstreams in [plan.md](plan.md). Rules for editing this file are in [AGENTS.md §5](AGENTS.md#5-talking-to-each-other-progressmd): edit only your own row and log section, append, never delete others' lines.

**Deadline:** 20 Dec 2026, midnight IST · **Base branch:** `ui/ux-plan`

## Status board

| WS | Name | Priority | Owner | Branch | Status | Updated |
|---|---|---|---|---|---|---|
| WS0 | Foundations: tokens, fonts, icons, base components | P0 | — | `ui/ws0-foundations` | todo | — |
| WS1 | App shell and alert centre (S1, global S3) | P0 | — | `ui/ws1-shell` | todo | — |
| WS2 | Control: hold card, switch model, budgets (S3, S4, S7) | P0 | — | `ui/ws2-control` | todo | — |
| WS3 | Overview and charts (S2, S4, S6) | P0 | — | `ui/ws3-overview` | todo | — |
| WS4 | Connect wizard and empty states (S5, S6) | P0 | — | `ui/ws4-connect` | todo | — |
| WS5 | Optimise polish (S8) | P1 | — | `ui/ws5-optimise` | todo | — |
| WS6 | New pages: App detail, Requests, Alerts, Settings (S9–S12) | P1 | — | `ui/ws6-pages` | todo | — |
| WS7 | QA: accessibility, themes, 375 px, demo run-through | P0 | — | read-only | todo | — |

Statuses: `todo` · `in progress` · `review` · `done` · `blocked`

## Milestones

- [x] Plan, agent rules and progress tracker written (`ui/ux-plan`, 18 Dec)
- [x] Design-system spec written with research sources (`design-system.md`) and UI diagrams (`ui-map.md`), 18 Dec
- [ ] WS0 merged: design tokens and base components available
- [ ] All P0 workstreams (WS1–WS4) in review
- [ ] WS7 demo checklist passes in light and dark mode
- [ ] P1 workstreams (WS5, WS6) done or cut
- [ ] `ui/ux-plan` handed to the user for merge

## Decisions

- 2026-12-18 · coordinator · Plan uses Geist fonts, `lucide-react` icons, Recharts for charts, indigo accent with status colours green/amber/orange/red. See `plan.md` §4.
- 2026-12-18 · coordinator · Open: shadcn/ui vs hand-written components; UI product name. See `plan.md` §8.
- 2026-12-18 · coordinator · Colours finalised and contrast-checked; chart palette validated with the dataviz script (3 series + Other, no status hues). Research recommends shadcn `dashboard-01` shell and TanStack Table v9; shadcn still needs the user's go-ahead. See `design-system.md`.

## Requests

<!-- - [ ] R1 · from wsN → wsM · what is needed. Blocking: yes/no -->

## Blockers

<!-- - [ ] B1 · wsN · problem. Tried: … Needs: … -->

## Log

### Coordinator
- 2026-12-18 · coordinator · done · Wrote plan.md, AGENTS.md and progress.md on branch `ui/ux-plan`. Next: start WS0.
- 2026-12-18 · coordinator · done · Ran deep research (24 sources, 25 claims verified). Wrote design-system.md (WS0's spec) and ui-map.md (Mermaid diagrams). Next: user decision on shadcn, then WS0.
- 2026-12-18 · coordinator · done · Low-fi wireframes on a Claude Design canvas (Overview, Hold dialog, Connect, Control): https://claude.ai/artifact/VQzqBQQRufkn9pwVZ2Rr2u
- 2026-12-18 · coordinator · done · Proto-personas written (personas.md): Priya (primary), Maya (secondary), Farhan (tertiary). Assumption-based; no interviews yet.
- 2026-12-18 · coordinator · done · Phone hold-dialog wireframe added to the canvas.
- 2026-12-18 · coordinator · in progress · First pass of WS0/WS1 in code: design tokens in globals.css (Arial removed), lucide-react, sidebar shell, StatusBadge, global HoldDialog (desktop dialog + phone bottom sheet), AlertBar restyle, AppsStrip on Overview, token classes across all pages. Sample-data mode: `npm run dev:mock` (AQ_MOCK=1, lib/mock.ts). Checked in browser at 1440 and 375 px, light and dark; lint and build pass. Not yet done: shadcn/ui, Requests/Alerts/Settings pages, chart band + anomaly markers.
- 2026-12-18 · coordinator · review · Applied persona-ux-report.md: all 7 Now items (hold call count blocked on backend) and Next 8–14, plus parts of 18 and 20. Details, files and blockers: ux-changes-log.md. Lint and build pass; not re-checked in the browser, as asked.
- 2026-12-18 · coordinator · review · Round 2 (rest of Next): /requests with URL filters, /apps/[app] with cost by release, /alerts, openable forecast with per-app table, app names linked everywhere. Lint and build pass. See ux-changes-log.md.
- 2026-12-18 · coordinator · review · Round 3 from the second persona pass: timer outcome in bar, sheet and Alerts (no dead Decide now), one banner, readable alert money, app page spent vs forecast, request row detail and plurals, plain spike settings, day-grouped Alerts, IAM list on Connect, CSV export. Lint and build pass. Waiting-call count still needs a proxy change.
- 2026-12-18 · coordinator · review · Round 4: waiting-call count from proxy (held.rs gauge per instance) through limit POST /v1/held and /v1/state waiting_calls to the hold sheet, Control, Overview and Requests. Dashboard build passes; Rust not compiled here (no toolchain).
- 2026-12-18 · coordinator · review · Round 5 (final) from persona-ux-rereview.md: Connect undo order and proxy-path line, phone width fixed on every page (checked at 375 px), focus on hold result and Why result, exact evidence windows, budget refusal vs rate limit via aq_budget_reached, latency in request details, header-first CSVs with scope columns, labelled Control fields, 24 h alert badge. Lint and build pass. Rust not compiled here.

### WS0 Foundations

### WS1 App shell

### WS2 Control

### WS3 Overview

### WS4 Connect

### WS5 Optimise

### WS6 New pages

### WS7 Review
