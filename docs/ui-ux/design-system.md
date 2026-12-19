# Design system

The single source of truth for how the Arthos dashboard looks and behaves. WS0 turns this into code (`dashboard/src/app/globals.css` and `dashboard/src/components/ui/`); every other workstream builds only with what is defined here. Related: [plan.md](plan.md) · [AGENTS.md](AGENTS.md) · [ui-map.md](ui-map.md) (diagrams).

**How sure we are.** Rules marked **[R]** come from the deep-research run of 18 Dec 2026 (claims verified 3-0 against the sources in §13). Rules marked **[G]** are general practice: the research found no verified evidence for those topics (decision dialogs, onboarding, empty states, skeletons, spacing, AI explanations), so treat them as sensible defaults, open to change.

> **Changed on 19 Dec 2026: the dashboard now has the public site's look.** Where the sections below differ, this box and `dashboard/src/app/globals.css` win. The principles, status rules, spacing and money formats are unchanged.
>
> - **Type:** Archivo everywhere, condensed for page titles and big figures (`.page-title`, `.figure`); IBM Plex Mono for ids and code. Was Geist. Both are in `lib/fonts.ts`, shared with the public site.
> - **Colour:** silver page, near-white panels, black text. The accent (`--primary`) is black in light mode and white in dark mode, so links are always underlined. Was indigo.
> - **Orange means a limit or a hold**, and nothing else. Warnings are ochre, so the two are not confused.
> - **Panels** (`.panel`, `.card`) are flat with one ruled line on top, not rounded boxes. Single numbers (`.stat`) have no box. Buttons are pills; fields keep small corners.
> - **The sidebar** is black in both themes (`.ink-zone`).
> - **Budgets** use `components/Gauge.tsx`: the amount fills up to its limit line. The status badge says the same in words.
> - **Never show a failed load as "nothing there".** `usePoll` returns a third value, `failed`; use `Unavailable` or `Waiting` from `components/ui.tsx`.
> - **One message, one button.** A page opens with what needs the owner. Everything else is closed behind one line that sums it up: `Fold.tsx` (rows) and `Details.tsx` (tabs).
> - **Forms open over the page** (`Popup.tsx`) and only when asked for. Rare settings sit under "More options".
> - **Words on screen:** `holding` reads "Waiting for you", `warning` reads "Nearly used up", a loop is an agent "repeating itself". A badge shows no figure, because the number is next to it.
> - **There is no header.** The sidebar and the page title do its job. The hold banner is left out on Overview, Control and Alerts, which say the same thing themselves.
> - Measured again after the change: no contrast failures on the pages checked, light and dark.

---

## 1. Principles

1. **General to specific.** Every page reads top-down: summary numbers, then a trend, then the detail table. Alerts link straight to the filtered view that explains them. [R1]
2. **Colour means something.** Neutral surfaces; one accent for actions; status colours only for system state, never decoration. [R6]
3. **Never colour alone.** Every status has a word and an icon; every chart series has a legend or label. [R8]
4. **Urgent things interrupt; everything else waits.** Only a hold (calls waiting on a human) may open a dialog over the page. [G]
5. **Show the work.** Money figures, forecasts and AI explanations say how they were calculated or checked. [G, from the product's own "checked against data" design]

## 2. Token architecture [R4, R5]

Four tiers; product code uses only the last two.

| Tier | Example | Who uses it |
|---|---|---|
| Raw value | `#4f46e5` | nobody directly |
| Core (primitive) | `--indigo-600` (Tailwind's palette) | token definitions only |
| **Semantic** | `--primary`, `--critical`, `--critical-subtle` | all components |
| **Component** (only when semantic is not clear enough) | `--chart-band`, `--sidebar-active` | that component |

- **Naming:** `--<role>[-<variant>][-foreground]`, following shadcn's `--primary` / `--primary-foreground` convention, extended with status pairs. [R4]
- **Dark mode is a remapping**, not overrides: every semantic token is defined under `:root` and `.dark`. Components never use Tailwind `dark:` variants. [R5]
- Theme follows the operating system by default, with a manual Light / Dark / System switch in Settings (adds the `.dark` class).

## 3. Colour

All pairs below were checked with the WCAG 2 contrast formula. Body text needs 4.5:1; large text (24 px+) and UI needed to understand the page (input borders, focus rings, icons that carry meaning) need 3:1. [R7]

### 3.1 Neutrals and accent

| Token | Light | Dark | Use | Contrast check |
|---|---|---|---|---|
| `--background` | `#fafafa` | `#09090b` | page | — |
| `--surface` | `#ffffff` | `#18181b` | cards, tables, dialogs | — |
| `--surface-muted` | `#f4f4f5` | `#27272a` | table header, hover rows, inactive tabs | — |
| `--border` | `#e4e4e7` | `#27272a` | card borders, dividers (decorative) | n/a (decorative) |
| `--border-input` | `#71717a` | `#71717a` | input, select, checkbox borders | 4.83 / 3.67 ✓ (≥3) |
| `--foreground` | `#18181b` | `#fafafa` | body text | 17.72 / 16.97 ✓ |
| `--muted-foreground` | `#52525b` | `#a1a1aa` | secondary text, captions | 7.73 / 6.91 ✓ |
| `--primary` | `#4f46e5` | `#818cf8` | primary buttons, links, selected nav | link on surface 6.29 / 5.94 ✓ |
| `--primary-foreground` | `#ffffff` | `#1e1b4b` | text on primary | 6.29 / 5.36 ✓ |
| `--ring` | `#4f46e5` | `#818cf8` | focus ring (2 px, 2 px offset) | 6.29 / 5.94 ✓ (≥3) |

Rejected during checks: `#a1a1aa` (light) and `#52525b` (dark) as input borders, at 2.56 and 2.29.

### 3.2 Status (system state only) [R6, R7]

Each status has three tokens: `--<status>` (text and icons on the normal surface), `--<status>-subtle` (badge or banner background) and `--<status>-solid` (strong fills such as a progress bar segment). Solids must reach 3:1 against the bar track (`--surface-muted`), so light-mode solids are the darker steps.

| Status | Meaning in this product | Light text / subtle bg | Dark text / subtle bg | Solid light / dark | Icon (lucide) |
|---|---|---|---|---|---|
| `success` | Normal: under budget, connected, check passed | `#047857` / `#ecfdf5` (5.21) | `#6ee7b7` / `#022c22` (9.94) | `#047857` / `#10b981` | `circle-check` |
| `info` | In progress: syncing, deploying stack, waiting for first call | `#1d4ed8` / `#eff6ff` (6.16) | `#93c5fd` / `#172554` (8.15) | `#1d4ed8` / `#3b82f6` | `info` / `loader` |
| `warning` | Warning: past warn level, data not updating | `#b45309` / `#fffbeb` (4.84) | `#fcd34d` / `#451a03` (10.39) | `#b45309` / `#f59e0b` (dark text on the dark-mode fill) | `triangle-alert` |
| `hold` | Holding: calls waiting for a decision | `#c2410c` / `#fff7ed` (4.88) | `#fdba74` / `#431407` (9.28) | `#c2410c` / `#f97316` | `circle-pause` |
| `critical` | Stopped, spike, failure | `#b91c1c` / `#fef2f2` (5.91) | `#fca5a5` / `#450a0a` (8.51) | `#dc2626` / `#ef4444` | `octagon-x` |
| `discovery` | New feature, onboarding tip | `#6d28d9` / `#f5f3ff` (6.48) | `#c4b5fd` / `#2e1065` (8.25) | `#6d28d9` / `#8b5cf6` | `sparkles` |

All status text colours also pass on the plain surface: light 5.02–6.47, dark 9.33–12.29. Solids against the track: light 4.39–4.99, dark 3.96–6.94. The brighter light-mode steps (`#10b981`, `#f59e0b`, `#f97316`) failed at 1.95–2.55 and were rejected.

**Destructive is an action, not a state.** [R6] The **Stop** button uses `--destructive` (`#dc2626` with white text, 4.83, both modes), separate from the `critical` state colour, so "this app is stopped" and "press to stop" are not confused.

Text on a light-mode solid is white (4.83–6.16). In dark mode the warning solid is bright amber and takes dark text (`#18181b`, 8.25); white on amber fails. [R7]

### 3.3 Budget mode mapping

| App mode (API `mode`) | Badge label | Status token | Icon |
|---|---|---|---|
| `normal` | Normal | `success` | `circle-check` |
| `warning` | Warning · 82% | `warning` | `triangle-alert` |
| `holding` | Holding · 3 calls waiting | `hold` | `circle-pause` |
| `stopped` | Stopped | `critical` | `octagon-x` |
| no budget | No budget | neutral (`--muted-foreground` on `--surface-muted`) | `circle-dashed` |

### 3.4 Chart colours [R9]

Chart series never use status colours, and status colours never stand in for a series. Palette: the validated default from the `dataviz` skill, re-run on our surfaces (light `#ffffff`, dark `#18181b`): all hard checks pass in both modes.

| Slot | Light | Dark |
|---|---|---|
| `--chart-1` blue | `#257de0` | `#338ced` |
| `--chart-2` orange | `#f47230` | `#e76624` |
| `--chart-3` aqua | `#00b894` | `#00a888` |
| `--chart-other` gray | `#a1a1aa` (2.56, label required) | `#71717a` (3.67) |

Rules:
- **At most 3 named series plus "Other."** The first three slots also pass the all-pairs test (scatter, small multiples). Slots 4–8 of the dataviz palette (yellow, magenta, green, violet, red) are deliberately not used: yellow, green and red sit too close to our status colours.
- Light-mode orange and aqua are below 3:1 on white, so every multi-series chart shows a legend and, where there's room, direct labels at line ends (relief rule).
- Colour follows the entity: `gpt-x` is always slot 1 wherever it appears on screen, even when filtered.
- Chart chrome: gridlines `#e7e7e7` / `#303030` (1 px, solid); axis `#c2c2c2` / `#474747`; axis and legend text `--muted-foreground`; reference lines (budget limit, warn level) 1.5 px dashed in `--muted-foreground`, labelled with name and value.
- Expected-range band: `--chart-1` at 10% opacity. Anomaly markers: `--critical-solid` dots, 8 px, with a 2 px surface ring, plus a label. [R11]

## 4. Typography

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `text-xs` | 12 / 16 | 400 | captions, axis ticks, badge text (never body) |
| `text-sm` | 14 / 20 | 400–500 | tables, form labels, nav, secondary text |
| `text-base` | 16 / 24 | 400 | body, dialog text |
| `text-lg` | 18 / 28 | 600 | card titles |
| `text-xl` | 20 / 28 | 600 | section titles |
| `text-2xl` | 24 / 32 | 600 | page titles |
| `text-3xl` | 30 / 36 | 600 | KPI values |

- **Font:** Geist Sans for everything; Geist Mono for model ids, request ids, API paths and code. Geist supports the OpenType `tnum` feature that tabular numbers need. [R10]
- **Fix first:** remove `font-family: Arial, Helvetica, sans-serif` from `body` in `globals.css`; it overrides Geist today.
- **Numbers:** `tabular-nums` on table columns, chart axes and any KPI value that refreshes live (so digits don't jitter every 5 s). Right-align numeric columns; keep decimals consistent within a column. [R10]
- **Money format:** under $1 show up to 6 decimals (`$0.000033`, AI calls are tiny); $1–$999 two decimals; $1,000+ compact (`$12.9K`). One formatter in `lib/format.ts`.
- Sentence case everywhere ("Spend today", not "Spend Today").

## 5. Spacing, layout, radius, elevation [G]

- **Spacing scale** (4 px base): 4, 8, 12, 16, 24, 32, 48, 64. Card padding 16 (dense) or 24; gap between cards 16; between page sections 32.
- **Page:** sidebar 240 px (collapsible to 56 px icons), content max-width 1280 px, page padding 24 (16 below 768 px).
- **Grid:** KPI row is 4 columns on desktop, 2 on tablet, 1 on phone.
- **Radius:** 6 inputs and buttons · 8 badges and small cards · 12 cards · 16 dialogs and drawers · full for pills and avatars.
- **Elevation:** flat cards with a 1 px `--border`. Shadows only on things that float: dropdowns and popovers (small), drawers and dialogs (large), toasts (medium). Dark mode uses a lighter surface (`--surface` → `#27272a`) instead of heavier shadows.
- **Breakpoints:** Tailwind defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). Must work at 375 px with no horizontal scroll; tables scroll inside their card.

## 6. Icons and motion [G]

- **Icons:** `lucide-react`, stroke 1.5, 16 px inline, 20 px in buttons and nav. Decorative icons get `aria-hidden`; icon-only buttons get `aria-label`. No emoji.
- **Motion durations:** 100 ms (press), 150 ms (hover, toggles), 200 ms (dropdowns, toasts in), 250 ms (dialogs, drawers in; out at 150 ms). Easing `cubic-bezier(0.2, 0, 0, 1)`. Animate `opacity` and `transform` only. Everything inside `@media (prefers-reduced-motion: no-preference)`.
- Live numbers update in place without animation; a value that changes by more than 20% gets a one-time 600 ms background pulse in `--surface-muted`.

## 7. App shell [R1, R2]

Based on shadcn/ui's official `dashboard-01` block: `AppSidebar` + `SiteHeader`, then `SectionCards`, then `ChartAreaInteractive`, then `DataTable`. [R2]

- **Sidebar:** product name; nav (Overview, Control, Optimise, Requests, Alerts, Settings); "Connect AWS" call to action until connected, then a connected-account status item at the bottom.
- **Header:** page title and breadcrumb; time-range picker (Last hour, Today, 7 days, 30 days, Month to date); live indicator (`info` dot "Live", `warning` "Not updating" with the reason on hover); alerts bell with unread count; theme switch.
- **Drill-down:** every alert, KPI card and table row links to the next level (Overview → App detail → Requests filtered to that app). The URL holds filters so links can be shared. [R1]

## 8. Component inventory

Built in `dashboard/src/components/ui/`. "shadcn" = add with the shadcn CLI (Radix variant), then restyle with our tokens. "Own" = hand-written. All must meet §11.

| Component | Source | Variants and states | Notes |
|---|---|---|---|
| Button | shadcn | primary, secondary, ghost, destructive, link; sm (32 px), md (36 px), lg (44 px); hover, focus, disabled, loading (spinner, keeps width) | Min touch target 44 px on mobile (pad the hit area) |
| Badge / StatusBadge | shadcn + own | neutral, success, info, warning, hold, critical, discovery | StatusBadge always renders icon + label from §3.3 |
| Card | shadcn | default, interactive (whole card is a link; hover border) | Header (title, description, action) · content · footer |
| StatCard (KPI) | own | with or without delta, sparkline, footnote | Label · value (`text-3xl`, tabular) · delta (signed, vs named period, arrow icon + colour) · footnote ("how this is calculated") [R2] |
| BudgetBar | own | normal, warning, hold, stopped | Track `--surface-muted`; fill by mode; tick at warn %; text "$4.10 of $5.00 (82%)" beside, not only inside |
| Chart (area/line/bar) | shadcn charts (Recharts) | single series, ≤3 series + Other, with band and anomaly markers | See §9 |
| DataTable | own, on TanStack Table v9 following shadcn's guide | sortable headers, pagination, column visibility, row click, empty, loading, error | One shared table for Requests, Alerts, Budgets, Decisions. Note v9 renamed `useReactTable` to `useTable`; v8 examples won't paste. [R3] |
| Tabs | shadcn | — | e.g. Overview breakdown by model / app / version / user |
| Dialog / AlertDialog | shadcn | default, destructive confirm | Focus trap, Escape closes, focus returns to the trigger |
| Sheet (drawer) | shadcn | right side, 480 px; full screen on phone | Budget create/edit, request detail |
| Toast | shadcn (Sonner) | success, info, warning, critical; with action ("Undo") | Bottom-right; 5 s, longer with an action; never for urgent decisions |
| Alert (inline banner) | shadcn | info, warning, hold, critical | Top of a page or card; can't be missed, doesn't block |
| Form field | shadcn (Field, Input, Select, Checkbox, RadioGroup, Switch, Slider) | default, focus, error, disabled | Visible label, hint below, error below field with icon, linked by `aria-describedby` |
| Stepper | own | step: todo, current, done, error | Connect wizard; numbered, with text labels |
| EmptyState | own | first-run, no results, error | Icon · one sentence · one action |
| Skeleton | shadcn | text line, stat card, chart, table rows | Same height as the real content (no layout shift) |
| Tooltip / HoverCard | shadcn | — | Also opens on keyboard focus |
| DropdownMenu, Command (search) | shadcn | — | Row actions; ⌘K quick search (P2) |
| DateRangePicker | shadcn (Popover + Calendar) | presets + custom | One per page, in the header |
| CountdownTimer | own | normal, < 60 s (hold colour), expired | Visual every second; screen reader announced at 60 s, 30 s, 10 s only |
| AIExplanation | own | loading, checked, unchecked (fallback), error | See §10.3 |
| CodeBlock / CopyField | own | — | Base URL to paste, CloudFormation link, IDs; copy button with "Copied" feedback |

## 9. Charts [R9, R11, R12, R13]

Load the `dataviz` skill before building any chart.

- **Spend over time** (Overview, App detail): area chart, one series (total) by default; split into at most 3 series + Other by model, app, version or user via tabs. A spike in one model hides in the total, so the split must be one click away. [R12]
- **Expected range and anomalies:** shaded band for the expected range, dotted line for the expected value, actual spend as a 2 px line, anomaly points as 8 px `critical` dots with a ring and a short label. Hover or focus on a point shows: time, actual, expected, % above expected, and an **Explain** button that opens the AI root-cause panel. [R11]
- **Budget lines:** dashed reference lines for the warn level and the limit, labelled "Warn $4.00" and "Limit $5.00".
- **Breakdowns:** horizontal bars sorted by value, ≤ 24 px thick, value at the bar end; top 5 + Other.
- **Anomaly cost % KPI (optional card):** cost of anomalous spend ÷ total AI spend; green < 2%, yellow 2–7%, red > 7%, thresholds adjustable. [R13]
- Every chart: crosshair tooltip on hover and keyboard focus, axis titles with units (`$ / min`), a "View as table" toggle, no dual axes, one y-axis starting at 0 for spend.

## 10. Key patterns

### 10.1 Hold decision ("Continue or stop?") [G]
The one moment that may interrupt. Calls are waiting and money or customers are affected either way.
- **Where:** an `AlertDialog` opens over any page when an app enters `holding`, and a pinned `hold` banner stays on Overview and Control until it is resolved. Closing the dialog (Escape or "Decide later") keeps the banner.
- **Content, in order:** title "support-bot reached its daily budget"; what is happening ("12 AI calls are waiting"); spend vs limit with BudgetBar; CountdownTimer with the default stated plainly ("If nobody decides in 4:32, calls will **stop**"); then actions.
- **Actions:** primary **Continue** with an amount chooser (+25%, +50%, +100%, custom, showing the new limit in dollars); secondary **Stop calls** in `destructive` style. No confirmation for Continue; a second click to confirm Stop. Buttons are labelled with the outcome, never "Yes / No".
- **After:** toast "Limit raised to $7.50. Held calls released." and the badge updates within 2 s. If the decision was already made elsewhere (another user or the timeout), show what happened instead of an error.

### 10.2 Connect wizard (time to first value) [G]
- Four numbered steps on one page with a Stepper: AWS account → Create stack → Choose apps → First call.
- Each waiting step says what is happening and how long it usually takes, and polls automatically; no "Refresh" button.
- Discovered apps are pre-ticked with the reason shown ("uses `OPENAI_API_KEY`"); the user confirms.
- A "Send a test request" option so the user sees a cost without waiting for real traffic.
- The final step celebrates the first call and links to Overview filtered to that app.

### 10.3 AI explanation [G]
- Lives in a card titled "Why did cost change?" or inside an anomaly tooltip's Explain action.
- States: loading (skeleton plus "Analysing 2 time windows…"), **checked** (`success` badge "Numbers checked against your data"), **fallback** (`info` note "AI summary hidden: a number didn't match the data. Showing the calculated summary." plus the calculated summary), error.
- Shows the cause list with share of change and likely range, then "Next step"; a "Show the data" disclosure lists the tool calls and the breakdown table.

### 10.4 Empty, loading, error, stale [G]
- **Empty (first run):** "No AI calls yet" + Connect AWS / Send test request.
- **Empty (filtered):** "No requests match these filters" + Clear filters.
- **Loading:** skeletons with the same layout; never a blank page or "Loading...".
- **Error:** what failed in plain words, plus Retry; the rest of the page keeps working.
- **Stale:** header indicator turns `warning` "Not updating since 14:05"; numbers stay visible.

### 10.5 Alerts
- Toast for confirmations; inline banner for warnings tied to a page; dialog only for holds (10.1).
- Alerts inbox: grouped by day, filter by level and app, each row links to the filtered view that explains it. [R1]

## 11. Accessibility checklist (every component)

- Contrast meets §3 in both themes; checked, not eyeballed.
- Never colour alone: icon + text on every status. [R8]
- Keyboard: all controls reachable in visual order; visible focus ring (`--ring`, 2 px, offset 2 px); dialogs trap focus and return it.
- Targets at least 24×24 px (WCAG 2.2), 44×44 px for primary actions on touch.
- Form errors next to the field and announced; never placeholder-only labels.
- Live regions: polite for new alerts and toasts; assertive only for a new hold.
- Respects `prefers-reduced-motion` and 200% zoom.

## 12. Implementation notes for WS0

1. Run `npx shadcn@latest init` in `dashboard/` (Tailwind 4, Radix variant, CSS variables). Check that it supports the installed Next.js 16 and React 19 before committing; read `node_modules/next/dist/docs/` first (see `dashboard/AGENTS.md`).
2. Replace the shadcn default colours with §3 tokens under `:root` and `.dark`, and expose them through `@theme inline` so Tailwind classes like `bg-surface` and `text-critical` work.
3. Remove the `body` Arial rule; set `font-feature-settings` defaults per §4.
4. Add `lucide-react`, `recharts` (via `shadcn add chart`), `@tanstack/react-table` (v9), `sonner`.
5. Build StatusBadge, StatCard, BudgetBar, EmptyState, CountdownTimer, and the shared DataTable; add a `/dev/ui` page that shows every component in both themes for review.
6. Add `lib/format.ts` (money, compact numbers, percent, relative time).

Starting point for `globals.css` (light shown; `.dark` mirrors it with the dark column values):

```css
@import "tailwindcss";

:root {
  --background: #fafafa;  --surface: #ffffff;  --surface-muted: #f4f4f5;
  --border: #e4e4e7;      --border-input: #71717a;
  --foreground: #18181b;  --muted-foreground: #52525b;
  --primary: #4f46e5;     --primary-foreground: #ffffff;  --ring: #4f46e5;
  --destructive: #dc2626; --destructive-foreground: #ffffff;
  --success: #047857;  --success-subtle: #ecfdf5;  --success-solid: #047857;
  --info: #1d4ed8;     --info-subtle: #eff6ff;     --info-solid: #1d4ed8;
  --warning: #b45309;  --warning-subtle: #fffbeb;  --warning-solid: #b45309;
  --hold: #c2410c;     --hold-subtle: #fff7ed;     --hold-solid: #c2410c;
  --critical: #b91c1c; --critical-subtle: #fef2f2; --critical-solid: #dc2626;
  --chart-1: #257de0;  --chart-2: #f47230;  --chart-3: #00b894;  --chart-other: #a1a1aa;
  --radius: 0.375rem;
}

@theme inline {
  --color-background: var(--background);
  --color-surface: var(--surface);
  --color-critical: var(--critical);
  --color-critical-subtle: var(--critical-subtle);
  /* …one line per token above… */
  --font-sans: var(--font-geist-sans);
  --font-mono: var(--font-geist-mono);
}
```

## 13. Sources

Research run of 18 Dec 2026: 24 sources read, 25 claims verified (all 3-0 except where noted), synthesised into the findings below.

| Ref | Finding | Sources |
|---|---|---|
| R1 | General-to-specific hierarchy; drill-downs; alerts link to dashboards | [Grafana dashboard best practices](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/) |
| R2 | shadcn `dashboard-01` shell: sidebar, header, section cards, area chart, data table; Radix and Base UI variants since Feb 2026 | [shadcn dashboard block](https://ui.shadcn.com/blocks/dashboard) · [shadcn changelog Feb 2026](https://ui.shadcn.com/docs/changelog/2026-02-blocks) |
| R3 | No prebuilt data table; build on TanStack Table v9 | [shadcn data table](https://ui.shadcn.com/docs/components/data-table) · [shadcn aria data table](https://ui.shadcn.com/docs/components/aria/data-table) |
| R4 | Token tiers and naming | [eBay Playbook tokens](https://playbook.ebay.com/design-system/tokens) · [Atlassian colour](https://atlassian.design/foundations/color-new) · [Primer token spec](https://unpkg.com/@primer/primitives@11.10.0/DESIGN_TOKENS_SPEC.md) · [Cognite Aura colour](https://docs.cognite.com/aura-design-system/foundations/color) |
| R5 | Dark mode as semantic remapping, no `dark:` overrides | eBay · Cognite · [shadcn theming](https://ui.shadcn.com/docs/theming) |
| R6 | Status semantics; status not decorative; destructive ≠ critical | Atlassian · Cognite · Primer |
| R7 | Paired foregrounds; 4.5:1 / 3:1; dark text on yellow | Atlassian · Primer · eBay |
| R8 | Never colour alone (WCAG 1.4.1) | [Washington Post accessibility: colour](https://build.washingtonpost.com/resources/accessibility/color) |
| R9 | Separate data-vis palette from status colours | Primer |
| R10 | `tabular-nums` needs a `tnum` font; right-align numbers | [Tailwind font-variant-numeric](https://tailwindcss.com/docs/font-variant-numeric) |
| R11 | Expected-range band, anomaly dots, Analyze action (medium confidence; one product's pattern) | [Adobe Analytics anomaly view](https://experienceleague.adobe.com/en/docs/analytics/analyze/analysis-workspace/anomaly-detection/view-anomalies) |
| R12 | Detect and show anomalies per subcategory, not only the total (medium) | [FinOps Foundation anomaly management](https://www.finops.org/framework/capabilities/anomaly-management) |
| R13 | Anomaly cost % KPI with 2% / 7% bands (medium; thresholds meant to be tuned) | FinOps Foundation |

**Gaps** (no verified evidence; §10 is general practice): urgent approve/stop dialog patterns, countdown behaviour, toasts vs banners, drawers, steppers and onboarding time-to-value, empty states, skeletons, spacing scales, presenting AI explanations, and how Helicone, Portkey, Langfuse, Datadog, Cloudflare, Vercel and Linear lay out their screens.
