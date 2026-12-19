# UX changes from the persona walkthrough

**Date:** 18 Dec 2026 · **Branch:** `ui/ux-plan` (not committed) · **Source:** [persona-ux-report.md](persona-ux-report.md)
**Guidance used:** `ui-ux-pro-max` (accessibility and touch first, 44px targets, labels and inline errors, status never by colour alone) and [taste-skill](https://github.com/leonxlnx/taste-skill) (dashboards start inside the task, evidence next to every action, no eyebrows or uppercase labels, no glow, one font family, long tables in their own scroll region, never invent metrics).

**Checks run:** `npm run lint` (clean) and `next build` (passes). Per your instruction, I did **not** re-check these changes in the browser.

## One fact that shaped the copy

I read the proxy before writing anything about production behaviour (`proxy/src/lib.rs`, `proxy/src/rules.rs`):

- A held call **waits** until the decision deadline plus 15 s, at most 5 minutes (`MAX_HOLD_S`).
- A stopped or timed-out call gets **HTTP 429** with code `aq_budget_reached`.
- If the limit service can't be reached, the proxy keeps the **last known rules**, or lets every call through if it never had any.
- The proxy itself sits in the request path; if it is down, calls fail. The page does not claim otherwise.

That answers report question 2 for the copy. Connect now says exactly this, and the request log labels 429s as **Refused: budget** rather than a production error.

## Now items

| # | Report item | What changed | Files |
|---|---|---|---|
| 1 | Production promise on Connect | New first line ("See and control what your AI apps spend, in about 2 minutes, without changing their code") and a "What this changes in production" box: one setting per ticked app, behaviour if our service is down, what happens at a budget limit (wait up to 5 min, then 429 `aq_budget_reached`), how to undo. | `app/connect/page.tsx` |
| 2 | Connect steps tell the truth | Step 2 shows "Stack ready" with the proxy URL once connected, with no AWS button or "Press Create stack". Before that it lists the three things the stack creates before the AWS button, which is now primary-coloured instead of warning-yellow, and says "usually 1–2 minutes". Inline "Enter all 12 digits" error on blur or submit (`aria-invalid`, `aria-describedby`). Step 1 collapses to "Account … in …" and the field is filled from the connection. Skeleton until the first status check, so no empty-wizard flash. Steps show Done / Now / Later in words as well as the badge. Step 4 offers "Go to Overview now" straight away, and after 45 s explains that an unused app won't send a call. | `app/connect/page.tsx` |
| 3 | One forecast | Optimise now reads the same `/api/costs/forecast` as Overview and says "same figure as on Overview". The GPU comparison uses that number. The sample data's GPU forecast matches too. | `app/optimise/page.tsx`, `lib/mock.ts` |
| 4 | Tie the spike to the explanation | "Why did cost change?" moved directly under the chart and answers by itself once per browser session while a spike is active, or when the URL is `/#why`. The spike alert has **See why**, the spend-pattern card has **Why did it change?**, and the chart shades the spike period with a "Why?" link. Tool names became plain words ("release history", "tokens per request"). The "checked" line only shows when `ai_checked` is true. | `components/WhyPanel.tsx`, `components/AlertBar.tsx`, `components/SpikePanel.tsx`, `app/page.tsx` |
| 5 | Hold dialog | Says what customers experience ("a slower answer until you decide") and what the default does ("Stopped calls get a budget error"). The result says the waiting calls are going through, or are refused, and the sheet **closes itself after 5 s** (Close stays for keyboard and screen-reader users). **The call count is not added:** the backend does not report it, so the "12 calls" was invented by my sample data. It now uses the limit engine's real wording. See Blockers. | `components/HoldDialog.tsx`, `lib/mock.ts` |
| 6 | Hide the developer banner | The purple banner is gone. In sample mode the sidebar footer says "Showing sample data" in small muted text. | `app/layout.tsx`, `components/shell/Sidebar.tsx` |
| 7 | Stop must ask | "Stop this app's AI calls…" opens an inline confirm on the card ("New calls get a budget error until you resume"), with **Stop calls** and **Cancel**. Deleting a budget uses the same pattern instead of `window.confirm`. | `app/control/page.tsx` |

## Next items

| # | Report item | What changed | Files |
|---|---|---|---|
| 8 | Plain language on Control | Removed "Cedar", `* (every app)` became "Every app (default)", rule codes removed, `hold 300s and ask` became "Hold up to 5 min and ask me". The form is hidden until **New budget** or **Edit**. It has presets (Daily $5 / Daily $50 / Monthly $500), a $5 default instead of $0.01, the wait in **minutes**, the model id under "Advanced", inline validation, and a plain-sentence preview of the rule before saving. | `app/control/page.tsx` |
| 9 | One decision UI | The dollar box and Continue/Stop on a holding card are gone. The card shows the countdown, the default and a single **Decide** button that opens the hold dialog. | `app/control/page.tsx` |
| 10 | Switch model as a card | New dialog (bottom sheet on phones) shows from → to, the saving, "applies to new calls without a deploy", and **Switch model** / **Not now**. Used by the alert ("Cheaper model…", no longer truncated) and Control ("Review switch"). Optimise's cheaper-model card links to Control (the API doesn't give it a target model id). | `components/SwitchModelDialog.tsx`, `components/AlertBar.tsx`, `app/control/page.tsx`, `app/optimise/page.tsx` |
| 11 | Quieter alerts | Only a hold is a full banner. Warnings and spikes are single compact lines (at most two) with one action each. | `components/AlertBar.tsx` |
| 12 | Numbers a person can scan | New `lib/format.ts`: one money rule (`$12.34`, `$1,234`, two significant digits under a cent: `$0.0084`, not `$0.008400`) and one count rule (`18,180`, then `35.5M`). Used on Overview, Control, the hold and switch dialogs, Why, Spend pattern and Optimise. The KPI value truncates instead of overflowing on 375 px. | `lib/format.ts` + the screens listed |
| 13 | Chart | Y axis labelled `$0` / half / max. Four time ticks plus "now". Spike period shaded with a legend line in words. The aria-label includes the peak and the spike. The "Spike detector" is renamed **Spend pattern per app** ("Usual rate" / "Spike · 4.3× usual"), with a line explaining it is separate from budgets, so "Normal" next to "On hold" no longer contradicts. | `app/page.tsx`, `components/SpikePanel.tsx` |
| 14 | Connected state | The sidebar shows "AWS connected" with the account and region (polls every 30 s). The phone top bar shows "Connected". | `components/shell/Sidebar.tsx` |
| — | Maya's five-second answer (her table, item 4) | Overview now opens with one sentence: "support-bot needs your decision. gift-shop-python is at 82% of its budget. 1 other app is within budget.", then the app cards, then the KPIs. KPIs cut from five to four: Tokens moved last, requests became a sub-line, and the forecast says "assuming the last 24 hours repeat". | `components/AppsStrip.tsx`, `app/page.tsx` |

## Round 2: the rest of the "Next" list

Done the same day, after the first round. Lint and build pass.

| Report item | What changed | Files |
|---|---|---|
| 15 Requests log (Priya table, items 6–7) | New **/requests**. Filters for time (1 h / 6 h / 24 h), app, version, model and result (OK / refused by a budget / errors), kept in the URL so other screens can link to a slice. The total line (calls, cost, refusals, errors) is recomputed after filtering. The table has its own scroll region and a sticky header. App names open the app page; a version filters to it. | `app/requests/page.tsx`, `lib/requests.ts`, `app/api/costs/requests/route.ts` (forwards to the cost service's existing `/v1/requests`) |
| 15 App page (Maya table, item 7) | New **/apps/[app]**. Budget bar with **Decide** or **Cheaper model**, this month's forecast for the app, spend-pattern status, cost **by release** (calls, input tokens per call, cost per call with change against the previous release), cost by model, latest calls. If a release raised cost per call by more than 25%, the page opens with that sentence and a "See its calls" link. | `app/apps/[app]/page.tsx` |
| 15 Alerts page | New **/alerts**. Full history (the bar only shows 30 minutes): "Not dismissed" / "All" tabs; each alert keeps its action (Decide, Cheaper model…, See why) and links to the app. | `app/alerts/page.tsx` |
| Farhan item 2: forecast you can open | The Overview forecast card is a button that opens the method in words and a per-app table (spent so far, per day, month-end, total), from the per-app forecast the cost service already returns. The card text now describes the real lookback (last 3 days), not "last 24 hours". | `app/page.tsx`, `app/optimise/page.tsx` |
| Priya item 6: explanation links to the raw rows | Each row of the "Why did cost change?" table opens /requests filtered to that app and release. | `components/WhyPanel.tsx` |
| Every app name is a link | App cards on Overview, Control card titles, latest-request rows, the forecast table and alerts open the app page. Overview's request table has "All requests". | `components/AppsStrip.tsx`, `app/control/page.tsx`, `app/page.tsx` |
| Navigation | Sidebar and phone tabs gain **Requests** and **Alerts**. The sidebar is wrapped in `<Suspense>`, which Next 16 needs for the dynamic app route. | `components/shell/Sidebar.tsx`, `app/layout.tsx` |
| Sample data | `/v1/requests` rows for 24 hours (gift-shop-python moves from v2.3 to v2.4 six hours ago with ~4× input tokens) and per-app forecasts. | `lib/mock.ts` |

Still open from the Next list: **switch from Optimise** (the recommendations API doesn't give the target model) and **/settings** (a Later item).

## Later items touched

| # | What changed |
|---|---|
| 18 | The GPU block on Optimise is folded behind a "Self-host on a GPU…" disclosure, below the savings. |
| 20 | Loading skeletons on Control (instead of "No apps yet" flashing), Connect and Optimise. Overview's empty copy no longer shows `127.0.0.1:8080`. |
| — | Connect checkboxes have labels (the whole row is the label) and are 20px. Unticked rows say why ("no AI library or AI key found"). |
| — | Long tables (requests, budgets, the Why breakdown) scroll in their own region (taste-skill). |
| — | Removed the uppercase eyebrow labels in the Why panel (taste-skill). |

## Not done, and why

| Item | Reason |
|---|---|
| 15 `/settings`, `/login` | Settings is a Later item; there is no sign-in yet. App, requests and alerts pages were added in round 2. |
| 16 CSV export, 17 team/owner | Need data the backend doesn't have. Report says "do not invent a FinOps screen for the demo". |
| 19 Settings page and theme switch | New screen; spike settings stay at the bottom of Control for now. |
| Forecast range / clickable forecast (Farhan item 2) | Needs per-app forecast data from the cost service. |
| Keyboard-only and screen-reader pass | Not run. The dialogs use native `<dialog>` with `showModal()`, which traps and returns focus. |

## Blockers and requests for the backend

- [ ] **Waiting-call count.** The control service doesn't report how many calls are held, so the hold dialog can't say "12 calls waiting". A `waiting_calls` field on the decision would fix it.
- [ ] **Switch target on savings ideas.** `/v1/recommendations` has the current `model` but not the cheaper one, so Optimise can't open the switch card directly.
- [ ] **Auto-explain cost.** On a real stack, "Why did cost change?" now runs once per browser session while a spike is active. Each run is several AI calls on AgentCore. Say if that should be opt-in instead.

## Open questions from the report, with the answers used here

1. Who is in the room: both personas; Connect's copy changed first.
2. Fail-open: answered from the proxy code (see top). Nothing beyond that is claimed.
3. Sample-data banner: hidden; a small sidebar note remains in sample mode only.
4. Indian digit groups: replaced with `en-US` grouping and compact counts.
5. gift-shop-java step 4: in sample mode, newly connected functions now send calls, so step 4 completes. On a real stack it completes on the first real call.


## Round 3: second persona walkthrough

Source: the second-pass `persona-ux-report.md` (18 Dec evening), which replaced the first report. Lint and build pass. Not checked in the browser.

### Now

| Report item | What changed | Files |
|---|---|---|
| 1 Timer runs out | The control service already writes a `decision` alert ("AI calls stopped (timeout).") when the timer fires; sample data now does the same. The bar shows a hold **only while its decision is still waiting**, so **Decide now** can no longer be dead. After a timeout the bar says "Nobody answered in time, so your default ran: support-bot is stopped. Its AI calls now get a budget error." with **Resume…** (opens the app page). If the sheet is open when time runs out, it changes to that result and stays until closed, with **Resume support-bot…**; it no longer vanishes. At 0:00 the countdown says "Time is up. Applying your default". | `components/AlertBar.tsx`, `components/HoldDialog.tsx`, `lib/mock.ts` |
| 2 Waiting-call count | **Not added: the proxy doesn't report a count.** Held calls wait inside the proxy and only reach the log when they finish or are refused, which is why Requests showed 0. The sheet now says exactly that, and Requests shows an "on hold" note for the app explaining where its calls are. A real count needs the proxy to report waiting calls (a backend change). | `components/HoldDialog.tsx`, `app/requests/page.tsx` |
| 3 `$5.000000` | The bar no longer prints the backend text. Every alert shown elsewhere goes through `alertText()`: `$5.000000` becomes `$5.00`, "day AI budget" becomes "daily AI budget", "(timeout)" becomes "(nobody answered in time, so your default applied)". | `lib/format.ts`, `app/alerts/page.tsx` |
| 4 Connect opens with a stale crisis | No alert bar on /connect. | `components/AlertBar.tsx` |

### Next

| Report item | What changed | Files |
|---|---|---|
| 5 "This month $136.02" | The app page shows **Spent so far** and **Month-end forecast** side by side, same size, with the formula under them. | `app/apps/[app]/page.tsx` |
| 6 Three banners on every page | The bar carries only holds and timer results. The 82% warning and the spike move to the app cards ("Spending 4.3× its usual rate") and to Overview's opening sentence; they stay in Alerts. The sidebar shows the number of alerts not dismissed. | `components/AlertBar.tsx`, `components/AppsStrip.tsx`, `components/shell/Sidebar.tsx` |
| 7 Requests copy and row detail | "1 request", "1 error". Version is a chip that says it filters. Each row expands to time (UTC), full model id, tokens in / out / cached, exact cost, HTTP status with `aq_budget_reached` for 429, finish reason and end user. Latency and the error body are **not recorded** per request by the cost service; the row says so rather than inventing them. | `app/requests/page.tsx`, `lib/csv.ts` |
| 8 Spike settings | Folded away under "Spike alerts" and written as one sentence: "For [every app], alert me when spending stays above usual for [5] minutes, but not when it costs less than $[x] an hour." App is a list of your apps, not `*`. "Bayesian change-point detection" is gone. | `components/SpikeSettings.tsx` |
| 9 Alerts history | Grouped by day. A hold shows "Then, 3 min ago: support-bot: AI calls stopped (nobody answered…)". Timer results are labelled "Stopped by the timer" with **Resume…**. **Decide** only appears while the decision is still waiting. | `app/alerts/page.tsx` |
| Priya 4 IAM / bucket | Connect's production box has "Exactly what the stack creates and may do": the proxy function, the role (external ID, 1 h sessions) with every IAM action from `infra/customer/stack.go`, and the private bucket (encrypted, public access blocked, HTTPS only, 30-day expiry). | `app/connect/page.tsx` |
| Priya: explanation rounding | Per-minute costs in the "Why" table use 4 decimals throughout, so `$0.01` no longer sits next to `$0.009`. | `components/WhyPanel.tsx` |
| Farhan 2 Forecast rows link | Already done in round 2. | — |

### Later

| Report item | What changed | Files |
|---|---|---|
| 10 CSV | **Download CSV** on the forecast breakdown (with the method as a comment line) and on Requests (the filtered rows, all columns). No team, owner or Settings yet. | `lib/csv.ts`, `app/page.tsx`, `app/requests/page.tsx` |
| 11 Caching idea has no dollar figure | Unchanged: the backend gives no saving for it. | — |

### Still open after round 3

- **Waiting-call count** (Now 2): needs the proxy to report how many calls are held.
- **Latency and error body per request**: the cost service doesn't store them.
- **Settings, team or owner, theme switch**: Later.
- Per-app disconnect still uses a browser confirm.

## Round 4: waiting-call count (backend change)

Closes report item **Now 2** ("Put the waiting-call count on the sheet"). The Rust code is written with tests but **not compiled or run yet**: this machine has no Rust toolchain.

**How it works**
- **Proxy** (`proxy/src/held.rs`, `proxy/src/lib.rs`):
  - each held call is counted per app while it waits;
  - each proxy instance reports its own count to the limit service: at once when the first call is held, then at most every 2 s while calls stay held (the hold loop now wakes every 5 s to keep reporting), and 0 when the last held call leaves;
  - reports are a gauge per instance (random id), not +1/−1 events, so a frozen or killed Lambda can't leave a stuck number;
  - a report waits at most 1 s and never fails a request.
  - New optional setting `HELD_URL`; by default it sits next to `RULES_URL` (`…/v1/rules` → `…/v1/held`).
- **Limit service** (`services/rust/limit/src/held.rs`, `api.rs`, `engine.rs`): new `POST /v1/held` (same API key as `/v1/rules`) keeps each instance's report in memory and adds up those from the last 15 s. `/v1/state` gives each app `waiting_calls`.
- **Platform API** (`infra/platform/stack.go`): route `POST /v1/held` to the limit service, beside `GET /v1/rules`.
- **Dashboard**: the hold sheet shows "12 calls are waiting right now". The Control holding card, Overview's opening sentence and the Requests on-hold note use the same number. If the limit service is older and sends no count, the screens fall back to the earlier wording.
- **Sample data**: about 12 calls a minute arrive while held, each waiting at most 5 minutes.

**Tests added**: proxy `held_calls_are_counted_and_reported`, `unheld_calls_send_no_held_report` and unit tests in `held.rs`; limit service unit tests in `held.rs` (sum across instances, silent instances drop out, 0 clears at once).

## Round 5 (final): persona re-review

Source: `persona-ux-rereview.md` (scores 7.5 / 7.5 / 7.5, up from 6.5 / 7 / 5). Dashboard lint and build pass. Checked in the browser at 375 px: every page is 375 px wide (Overview with the forecast open, App detail, Control with the budget form open, Requests with a row open, Alerts, Optimise, Connect), with no script errors and no unlabelled form fields. The Rust changes are not compiled here (no toolchain).

| Fix order item | What changed | Files |
|---|---|---|
| 1 Connect undo order | Undo now reads: disconnect each app, check its calls work directly, **then** delete the stack, and says why (deleting first leaves apps pointing at a proxy that no longer exists). A new line says the proxy is in the call path, so if it fails those calls fail. While any app still points at the proxy, Connect names it under the app list. Disconnect is an inline confirm instead of a browser dialog, and a failed disconnect is reported. | `app/connect/page.tsx` |
| 2 Phone width | Two causes, both fixed. (a) Screen-reader-only labels inside scroll areas were positioned against an outer box and pushed the page to 448–588 px; every scroll area now anchors them. (b) Grid sections on App detail and Overview didn't shrink (`min-w-0`), and Overview's breakdown tables now scroll inside their card. | `components/shell/Sidebar.tsx`, `app/apps/[app]/page.tsx`, `app/page.tsx`, `app/control/page.tsx`, `app/requests/page.tsx`, `components/WhyPanel.tsx` |
| 2 Timeout focus | When the hold sheet switches to its result, focus moves to **Resume …** (or the result), not the page body. | `components/HoldDialog.tsx` |
| 3 Why result focus | Opening "See why" from an alert or `/#why` scrolls to the finished explanation and focuses it. | `components/WhyPanel.tsx` |
| 3 Exact evidence windows | Each row of the "Why" table opens Requests for the exact window compared (`from`/`to` in the URL), with a **before** link for the earlier window. Requests shows the fixed range ("18 Dec 15:07–16:07 UTC"), loads it once, and choosing a time window goes back to live. | `components/WhyPanel.tsx`, `app/requests/page.tsx`, `lib/requests.ts` |
| 3 Throttle vs budget | The proxy records budget refusals with finish reason `aq_budget_reached` (test updated). The dashboard shows **Refused: budget** only for those; any other 429 is **Rate limited (429)**. The cost service now returns the finish reason on Overview's latest calls, and **latency** on `/v1/requests` (it was already stored), so row details show latency. The provider's error body is still not stored, and the row says so. | `proxy/src/lib.rs`, `proxy/tests/flow.rs`, `services/rust/cost/src/api.rs`, `services/rust/cost/src/analytics.rs`, `lib/requests.ts`, `app/page.tsx`, `app/requests/page.tsx`, `lib/mock.ts` |
| 4 CSVs | The header is always the first line. Scope is in columns on every row: Requests adds `export_from_utc`, `export_to_utc`, `export_filters`, `export_truncated`, `exported_at_utc` and `latency_ms`; the forecast adds `lookback_hours`, `method`, `exported_at_utc`. When the 5,000-call cap cuts a range, the page says so in the summary line. | `lib/csv.ts`, `app/requests/page.tsx`, `app/page.tsx` |
| Maya: Control form | The period, wait-minutes, no-answer and advanced-model fields have accessible names. The preview says "The app you choose: …" instead of "…:" before an app is picked. | `app/control/page.tsx` |
| Alerts count | The sidebar badge counts alerts from the last 24 hours that aren't dismissed; older history stays on the Alerts page. | `components/shell/Sidebar.tsx` |
| 5 Allocation | Deferred, as the report says, until the data has a team or owner. | — |

### Before production

- Install Rust and Go, then run `cargo test` (proxy, cost, limit) and `go test` (control, account, optimisation). Rounds 4 and 5 changed Rust code that hasn't been compiled here.
- Deploy proxy, cost service and limit service together: the dashboard works with older services (it falls back where `waiting_calls`, `latency_ms` or `finish_reason` are missing), but **older proxies record budget refusals without a finish reason**, so those show as "Rate limited (429)" until the proxy is updated.
- Not checked in this pass: a full screen-reader run, every page in light mode, real AWS onboarding.

## Merge with master (Phase 6–8): keep this design, port master's features

Decision (user): keep this branch's persona-reviewed design and pages; rebuild master's new features inside it.

**Backend (both sides kept)**
- Limit service: `/v1/held` joins master's proxy-facing router and now checks the caller's key like `/v1/rules`: a customer key may only report held calls for its own tenant. API Gateway route added beside `/v1/tests/claim`.
- Engine keeps master's `turn` lock and saved-state copy, plus the held-call counts.
- Proxy: `held_url` and master's `finished_tests` both in state; a budget refusal clears the loop info (master) and is still marked `aq_budget_reached` (this branch). `examples/load.rs` gets `held_url`.
- Cost service: request rows carry `latency_ms` and master's `test_id`, `conversation`, `step`.

**Dashboard**
- API: master's `relay()` with sign-in and tenant from the session; the sample-data hook moved into it. `/api/costs/requests` is now a relay. Hard-coded `tenant=dev` removed everywhere.
- Shell: master's top nav replaced by the sidebar, which gains Settings, the signed-in user, "View only" for viewers, sign-out, and a demo banner with "Leave the demo". `/welcome` shows the name only.
- Theme: master's colour names (ink, paper, mint, amber, red, lavender…) and `.card/.btn/.field/.table/.mono` are drawn from this design's tokens, so master's panels follow light and dark mode. `components/ui.tsx` restyled (sentence-case headings, rounded cards, pill tags).
- Viewers and demo visitors: hold dialog becomes read-only ("Ask an admin"), Control hides stop/resume/switch/budget edits, spike settings form hidden, Connect shows a short note, dismiss hidden in the demo.
- Alert bar: master's loop alerts join holds and timeout outcomes, with "Stop this loop…" and a confirm step (admins only).
- Pages: Overview + Getting started checklist and Cost per conversation; Control + loop guard, releases, change history; Optimise + Saved this month, "Try it on a few calls" and cost tests; Connect gets master's provider choice (Hive / OpenAI / other with address check), ECS services, the stack's exact permissions (no bucket any more) and watched apps; Settings and Welcome from master.
- Sample-data mode answers master's new endpoints (team, channels, prices, changes, loops, tests, models, savings, conversations, watched apps).

**Checked:** ESLint clean, `tsc` clean, `next build` passes, master's 9 sign-in tests pass against the build, all pages 375 px wide with no overflow (Settings fixed: long select options widened the page). Rust and Go were not compiled here (no toolchain); CI should run them.

## Round 6, 19 Dec 2026: simpler Overview and Control, new name

- The product is now called Arthos. The GitHub repository, Go module paths, the Cognito address and the CloudWatch names keep "AlphaQHard", because changing them breaks links or recreates resources.
- **Overview:** one message with one button, solid figures with a bar (`Gauge.tsx`), three numbers, the explanation under the chart, tables in a closed Details area, 5 latest calls.
- **Control:** each card shows its rule in plain words and has its own Change budget button; the budget form opens over the page. The Budgets table and the Past decisions list are gone: both said what the cards and Past changes already say. The other parts are one line each (`Fold.tsx`) and open by themselves only when something needs the owner.
- **Optimise:** ideas come first, the measured one at the top, each with one button and its proof under "How do we know?". The test form opens over the page, already filled in. Test results lead with the cost per call; the table is one click away. Past switches and running a model yourself are one line each.
- **Alerts:** two groups. "Needs you" holds only what is still open (waiting calls, stopped apps, agents repeating themselves, rises in spending, disconnected apps, missing prices), each with the button that answers it. The rest is listed by day under "For your information". The banner is hidden here, because the page says the same.
- **Requests:** time buttons and an app picker first; version, model and result are behind "More filters". Four columns (app, model, result, cost) instead of eight, the rest opens under the row. Rows are grouped by day, 50 at a time, and an open row stays open when new calls arrive.
- **Settings:** each part shows only what is set. Forms open over the page (`Popup.tsx`, shared with Control and Optimise) from Set up, Invite someone, Add a price and Change. "Add the price" on other pages opens the form with the model filled in.
- **Budget pop-up:** shorter wording. After an answer it always shows the right confirmation; before, a refresh could replace it with "you already decided".
- **Sign in:** the Google button carries Google's logo. It shows only where Google sign-in is set up.
- **Connect:** a Kubernetes section under the apps, only for customers who have EKS clusters. Each cluster says what is needed next: two commands to let us look, or the apps found with the line to add.

## Round 7, 20 Dec 2026: alerts and reasons a newcomer can read

- **Spike alerts** are about the app they name. Before, the explanation compared all apps together, so an app's rise could be "explained" by another app's fall. They show now, usual and since, then one reason. Amounts are per hour. Older alerts are shown the same way.
- **Every alert leads somewhere:** the whole row opens the place where it can be dealt with (`src/lib/alerts.ts`), at the time of the alert for a spike. Slack and email links do the same (`pageFor` in the notification service).
- **Why did cost change?** One line on what happened, the AI's three short sentences, what made it go up with a bar each, and buttons for the next step. Shares, ranges and the table are under "All the figures". It can be asked for one app.
- **Releases** are compared over their whole life, not the last 24 hours, always with the name of the version they are compared with, and with how sure we are: too early (under 20 calls), not sure yet (under a day in use, or a wide range) or well measured. Older releases are remembered when their calls are no longer read.
- **GPU servers** are a list: three recommended (most GPU memory for the money, the cheapest of each size), the rest by price, 8 a page, next to the customer's own AI bill. "Launch for me" shows only on a server the account may start.
- **Pages:** Requests 25 at a time, alerts 10 at a time (the newest 100), GPU servers 8 (`Pager.tsx`).
- **Drop-downs** have their own background and text colour, because some systems drew light text on a white list.
- The made-up shop releases a new version every two days instead of three times a day.
