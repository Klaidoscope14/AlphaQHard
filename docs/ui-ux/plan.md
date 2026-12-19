> The plan from 18 Dec 2026, kept as a record. The dashboard changed since: see [ux-changes-log.md](ux-changes-log.md), and [ui-map.md](ui-map.md) for how it fits together now.

# Dashboard UX and UI plan

**Owner:** UI/UX workstream · **Branch base:** `ui/ux-plan` · **Deadline:** 20 Dec 2026, midnight IST (submission)
**Related:** [design-system.md](design-system.md) (tokens, components, patterns) · [ui-map.md](ui-map.md) (diagrams) · [AGENTS.md](AGENTS.md) (how agents work together) · [PRD](../PRD.md)

## 1. Goal

Make the dashboard feel like one finished product, and make the demo story impossible to fumble:

> setup → cost appears → spike alert with explanation → switch model → hold and continue (PRD §10)

Two kinds of work:

- **UX smoothing:** fewer clicks, clear next steps, no dead ends, obvious urgent moments.
- **UI beautification:** one design system, real charts, consistent components, both themes.

Out of scope: backend changes. If a screen needs data the API does not give, tell the coordinator instead of changing a service.

## 2. Who uses it

> Full proto-personas, with pains, goals, screen-by-screen consequences and a validation plan: [personas.md](personas.md) (Platform Priya, Manager Maya, FinOps Farhan).

| Persona | Comes to the dashboard to | Screens they care about |
|---|---|---|
| DevOps / platform engineer (primary) | Connect the account, check nothing broke | Connect, Overview, Settings |
| Engineering manager | Watch spend, approve continue/stop, switch models | Overview, Hold decision, Switch model, Budgets, App detail |
| Finance / FinOps | Forecasts, cost per product | Overview, App detail, Optimise |

## 3. Screens

Priority: **P0** = needed for the demo, **P1** = if time allows, **P2** = present as designed, not built.

| # | Screen | Route | Today | Priority |
|---|---|---|---|---|
| S1 | App shell (sidebar nav, header, live status, alert centre) | `layout.tsx` | Top nav + alert bar | P0 |
| S2 | Overview (was Observe) | `/` | Exists, overloaded | P0 |
| S3 | Hold decision ("Continue or stop?") | global dialog + `/control` | Buried in an app card | P0 |
| S4 | Switch-model card (80% warning) | Overview + `/control` | Small underlined link | P0 |
| S5 | Connect wizard | `/connect` | Exists, plain | P0 |
| S6 | Empty states (no account, no calls yet, no budgets) | all pages | Missing | P0 |
| S7 | Budgets list + create/edit drawer | `/control` | Long raw form | P0 |
| S8 | Optimise (savings ideas, GPU cards) | `/optimise` | Exists, plain | P1 |
| S9 | App detail | `/apps/[app]` | Missing | P1 |
| S10 | Requests log with filters | `/requests` | Bottom of Observe | P1 |
| S11 | Alerts inbox | `/alerts` | Top bar only | P1 |
| S12 | Settings: alerts, connected account | `/settings` | Spike settings component only | P1 |
| S13 | Sign in / landing | `/login` | Missing | P2 (simple landing only) |
| S14 | Settings: team and roles | `/settings/team` | Missing | P2 |

### Screen requirements

**S1 App shell**
- Left sidebar: Overview, Control, Optimise, (Requests, Alerts when built), Settings; Connect AWS as a call to action until connected, then a "Connected" status item.
- Header: page title, last-updated time, a live/stale indicator (green dot "Live", amber "Not updating" with the error on hover).
- Alert centre: bell with unread count; critical alerts (hold) also raise S3.
- Collapses to a top bar with a menu button below 768px.

**S2 Overview**: answers "am I OK?" in 5 seconds.
- Top row: 4 stat cards: Spend today, Month-end forecast, Spend last hour, Requests today. Tokens move to App detail.
- Status strip: one line per app with mode badge (Normal / Warning / Holding / Stopped), budget bar, spend vs limit.
- Cost chart: spend per minute, last hour, with hover tooltip; spike alerts marked on the chart.
- Spike panel + "Why did cost change?" merged into one *Insights* card: alert, probability, AI explanation, "checked against data" badge.
- Breakdowns (by model, by app/version) as compact tables with share bars.
- Latest requests: 10 rows and a "View all" link to S10.

**S3 Hold decision**: the most urgent moment.
- Appears as a modal dialog on any page when an app enters Holding, and as a pinned card on `/control`.
- Shows: app, limit reached, spend, how many calls are waiting, countdown to the default action and what the default is.
- Two clear buttons: **Continue** (with amount to add, preset +25% / +50% / +100% / custom) and **Stop**. Destructive styling on Stop.
- After a choice: success toast, dialog closes, app badge updates within 2 s.
- Accessible: focus moves into the dialog, Escape closes it but leaves the pinned card, countdown announced politely, not every second.

**S4 Switch model**
- Card: "support-bot used 82% of its daily budget. Switch deepseek-v4 → deepseek-flash and save about 75% per token." Buttons: Switch / Not now. After switching: "Switched. Undo".
- Shows on Overview (status strip) and in the app's Control card.

**S5 Connect wizard**
- Stepper with 4 steps and progress: Account → Create stack → Choose apps → First call.
- Each waiting step shows what is happening and roughly how long ("CloudFormation usually takes 1–2 minutes").
- Discovered apps as a checklist with the reason each was pre-ticked ("uses `OPENAI_API_KEY`").
- Final step celebrates the first call and links to Overview.

**S6 Empty states**: icon, one sentence, one action. E.g. Overview with no data: "No AI calls yet. Connect your AWS account or send a test request." + button.

**S7 Budgets**
- Table: app, period, limit, warn at, at limit, default; edit/delete per row.
- Create/edit in a side drawer with plain language: "Warn me at 80%", "When the limit is reached: hold calls and ask me / stop calls", "If nobody answers within 5 minutes: stop / continue". Hold timeout as minutes, not seconds.
- Presets: Daily $5 / Daily $50 / Monthly $500.
- Inline validation next to each field.

**S8 Optimise**: savings ideas as cards with estimated monthly saving first, formula in a disclosure; GPU cards with price/hour, monthly estimate, quota status badge.

**S9 App detail**: header with mode badge and budget bar; spend chart; versions table; models table; recent alerts; budget and switch-model actions.

**S10 Requests log**: filter by app, version, model, user, status; sort by cost; pagination; row click shows tokens and latency.

**S11 Alerts inbox**: list grouped by day, filter by level; each spike alert expands to its explanation.

**S12 Settings**: spike wait time (existing `SpikeSettings`), connected account and apps with Disconnect.

## 4. Design system

> **Superseded by [design-system.md](design-system.md)**, the full spec with exact, contrast-checked colours, the chart palette, component inventory, key patterns and research sources. Where this summary and that file differ, that file wins. Diagrams of the UI are in [ui-map.md](ui-map.md).

Follows the ui-ux-pro-max rules: accessibility first, semantic tokens, one icon family, both themes checked.

### Style
Calm, data-dense operations dashboard: neutral surfaces, one accent colour, colour reserved for meaning (status). Flat, thin borders, soft shadows only on overlays. No gradients or emoji.

### Colour tokens (in `globals.css` via Tailwind 4 `@theme`)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | zinc-50 `#fafafa` | `#0a0a0a` | page |
| `--surface` | white | zinc-900 `#18181b` | cards |
| `--border` | zinc-200 | zinc-800 | dividers, card borders |
| `--foreground` | zinc-900 | zinc-100 | body text |
| `--muted` | zinc-500 | zinc-400 | secondary text (check 4.5:1) |
| `--primary` | indigo-600 | indigo-400 | primary buttons, links, chart line |
| `--success` | emerald-600 | emerald-400 | Normal mode |
| `--warning` | amber-600 | amber-400 | Warning mode, stale data |
| `--hold` | orange-600 | orange-400 | Holding mode |
| `--danger` | red-600 | red-400 | Stopped mode, destructive actions |

Status is never colour alone: every badge has an icon and a word (Normal, Warning, Holding, Stopped).

### Typography
- Geist Sans for UI, Geist Mono for model ids, request ids, code. **Fix:** remove `font-family: Arial` from `body` in `globals.css`.
- Scale: 12 (captions only) / 14 (tables, secondary) / 16 (body) / 20 / 24 / 30 (page titles). Line height 1.5 for body.
- Money and counts use `tabular-nums` so columns line up.

### Spacing, radius, shadow
- 4/8 px rhythm; card padding 16/24; section gaps 24/32.
- Radius: 6 (inputs, buttons), 8 (badges), 12 (cards), 16 (dialogs).
- Shadow only on dialogs, drawers, toasts and popovers.

### Icons
`lucide-react`, 1.5 px stroke, 16 px in text, 20 px in buttons and nav. Decorative icons `aria-hidden`; icon-only buttons have `aria-label`.

### Components (in `dashboard/src/components/ui/`)
Button (primary, secondary, ghost, destructive; sizes; loading state), Card, Stat, Badge / ModeBadge, ProgressBar (budget bar with warn marker), Table, Dialog, Drawer, Toast, Tabs, Field (label, hint, inline error), Select, EmptyState, Skeleton, Stepper, Tooltip.

Recommended approach: shadcn/ui components (Radix primitives, copied into the repo) for Dialog, Drawer, Toast, Tooltip, Select, because they handle focus and keyboard correctly. Simple ones (Card, Stat, Badge) can be hand-written. Check Tailwind 4 and React 19 compatibility when adding them.

### Charts
- Library: Recharts (check React 19 support at install time).
- Load the `dataviz` skill before writing any chart.
- Tooltips on hover and keyboard focus, labelled axes with units ($ / min), legends when more than one series, colours from tokens, annotate spikes with a marker and label, not colour only.

### Motion
150–200 ms for hovers and toggles, 200–250 ms for dialogs/drawers (exit faster than enter), only `opacity` and `transform`, all wrapped in `prefers-reduced-motion`.

### Feedback states
Every data panel has: loading (skeleton, reserved height so nothing jumps), empty, error (message + Retry), and stale (amber "Not updating" in the header).

## 5. Work breakdown

Workstreams are sized for one agent each. **WS0 must merge before any other starts.** After that, WS1–WS6 can run in parallel because they own different files (see [AGENTS.md](AGENTS.md#file-ownership)).

| WS | Name | Screens | Depends on | Priority |
|---|---|---|---|---|
| WS0 | Foundations: tokens, fonts, icons, base components | — | — | P0 |
| WS1 | App shell and alert centre | S1, S3 (global dialog) | WS0 | P0 |
| WS2 | Control: hold decision card, switch model, budgets drawer | S3 (page card), S4, S7 | WS0 | P0 |
| WS3 | Overview and charts | S2, S4 (on Overview), S6 (Overview) | WS0 | P0 |
| WS4 | Connect wizard and empty states | S5, S6 | WS0 | P0 |
| WS5 | Optimise polish | S8 | WS0 | P1 |
| WS6 | New pages: App detail, Requests, Alerts, Settings | S9–S12 | WS0, WS1 (nav entries) | P1 |
| WS7 | QA: accessibility, both themes, 375 px, demo run-through | all | WS1–WS4 | P0 |

## 6. Definition of done (every task)

- [ ] `npm run lint` and `npm run build` pass in `dashboard/`
- [ ] Works in light and dark mode; text contrast at least 4.5:1
- [ ] Usable at 375 px width with no horizontal scroll
- [ ] Keyboard: every control reachable, visible focus ring, dialogs trap and return focus
- [ ] Loading, empty, error states present
- [ ] Status never shown by colour alone
- [ ] Only design tokens, no raw hex in components
- [ ] Icons from `lucide-react`, no emoji
- [ ] Checked against the real local stack (`make dev`) or, if that is not running, with the reason noted

## 7. Demo checklist (WS7 runs this last)

1. Open the dashboard with no data: empty state points to Connect.
2. Connect wizard: account → stack → apps → first call appears.
3. Overview: cost appears within 10 s, chart updates.
4. `make traffic`: spike alert appears with explanation and "checked" badge.
5. 80% warning: switch-model card, Switch, new requests use the new model.
6. 100%: hold dialog appears on whatever page is open; Continue releases calls.
7. Repeat steps 3–6 in dark mode.

## 8. Open questions

- Product name for the UI: Arthos, chosen 19 Dec 2026.
- Do we add shadcn/ui (new dependencies) or hand-write all components?
- Who records the demo, and on which theme?
