> Kept as a record. It describes the dashboard before the redesign of 19 Dec 2026; later changes are in [ux-changes-log.md](ux-changes-log.md).

# Persona UX re-review — two iterations each

18 Dec 2026 · [Local dashboard](http://localhost:3000/) · Sample data · Compared with the [previous scored walkthrough](persona-ux-report.md).

I ran six task-based browser walkthroughs, two for each [proto-persona](personas.md). I used desktop and 375 px layouts, with a light-mode check on App detail and Control. The shared demo had already timed out, so the active hold → timeout transition used a tab-only replay of those API states. Recovery then landed on the actual stopped app. I did not change shared budgets or AWS resources. These are expert walkthrough scores, not user research: 8 means the task is clear with minor friction, 6 means it requires digging or leaves an important doubt, and 4 means a material part of the task is blocked.

## Scorecard

| Screen | Priya | Maya | Farhan | Main reason |
|---|---:|---:|---:|---|
| Overview | 7.5 | 7.5 | 8 | Status and forecast are easy to find; phone layout still overflows. |
| Connect | 6.5 | — | — | Good production and permissions disclosure, but unsafe rollback wording. |
| Alerts | 7.5 | 7 | — | Spike leads to evidence; timeout has a recovery link. Count includes historical, undismissed alerts. |
| App detail | 7.5 | 7 | 8 | Release and forecast labels are useful; the release section widens the whole phone page. |
| Requests | 7.5 | — | 6.5 | Release links and row details work; dates and completeness are weak in the export. |
| Hold / timeout | — | 8 | — | Queue and default are clear; outcome stays open, but focus falls to the page body. |
| Control | — | 7 | — | Budget preset and rule preview work; phone width and unnamed selects hurt usability. |
| Optimise | — | — | 7.5 | Forecast agrees with Overview, and price assumptions are shown. |
| **Overall task judgment** | **7.5** (was 6.5) | **7.5** (was 7) | **7.5** (was 5) | Not a mean of every screen. “—” means not scored for that persona in this pass. |

## Platform Priya

### Iteration 1 — decide whether to connect an AWS account · 6.5/10

Opened Connect from Overview and expanded “Exactly what the stack creates and may do.” The wizard is no longer interrupted by alert banners in the current state. The disclosure names the proxy Lambda, assumed role, permission actions, and private S3 bucket. The production summary makes a useful distinction between the budget service being unavailable and a deliberate budget stop.

The remaining blocker is “To undo: disconnect an app here, or delete the stack in AWS.” Those actions are not equivalent. The account service restores the app’s original endpoint on Disconnect; the CloudFormation stack owns the proxy, not the existing app’s settings. Deleting the stack first could leave those settings pointing to a proxy that no longer exists. Also, the copy covers loss of the budget service, not loss of the proxy endpoint itself. No real stack or proxy outage was tested.

### Iteration 2 — trace a spend spike to a release and request · 8/10

Clicked **Alerts → See why → gift-shop-python v2.4**. The explanation loaded, named the release and prompt growth, and displayed the before/after rates at useful precision (`$0.0120` and `$0.0440` per minute for the release). The drill-down opened Requests with the last-hour, app, and version filters already set. Row details exposed full UTC timestamp, provider/model, token counts, precise cost, and HTTP result. The UI acknowledges that latency and upstream error bodies are not recorded in this view.

The evidence link gets Priya to the right release, but it opens a rolling hour, not a frozen copy of the exact evidence window. The explanation also loaded with its section below the viewport after following the alert link in this run; it should scroll and focus the result once ready. Separately, the current status helper labels every HTTP 429 as a budget refusal. That is a code-review finding, not a reproduced provider throttle. Show **Refused: budget** only when a policy outcome or `aq_budget_reached` identifies it.

## Manager Maya

### Iteration 1 — read status, find the release, draft a budget · 7.5/10

Overview said support-bot was stopped and gift-shop was at 82% and spending 4.3× its usual rate. The app page put **v2.4** and its per-call cost increase above the release table. In Control, **New budget → Monthly $500** changed both the fields and the preview to `$500.00 per month`; the preview also stated the warning threshold, hold behavior, and no-answer default. I cancelled the draft. The period and no-answer dropdowns had no accessible names in the form snapshot. Give them labels and use something clearer than `…:` in the preview before an app has been picked.

### Iteration 2 — handle a hold on a phone and recover after expiry · 7.5/10

At 375 px, the hold sheet displayed **12 calls waiting**, `$5.00 of $5.00`, the countdown, the stop default, and **Continue · raise to $7.50**. It explained why waiting calls do not appear in Requests yet. A Tab press stayed within the open sheet. With the browser replay switched to timeout, the sheet stayed open with a plain-language outcome, the old **Decide now** was removed, and **Resume support-bot…** led to the stopped app and a priced recovery action. This fixes the dead-button failure in the prior walkthrough at the UI-state level. I did not submit Continue, Stop, or Resume.

Two issues remain. When the focused hold control disappeared, focus fell to `body` instead of moving to the result or a recovery action. And the phone page itself exceeded the viewport: at 375 px emulation, document widths reached 448 px on Overview, 518 px on App detail, and 588 px on Control. On App detail, the 460 px release table expanded its parent section instead of scrolling only inside it. The sheet itself fit, but the post-timeout recovery screen did not.

## FinOps Farhan

### Iteration 1 — explain the forecast and check the same number elsewhere · 8/10

Expanded Overview’s **$289.70** forecast. The 72-hour daily rate, `$158.40` spent, `$10.10/day`, and 13 days remaining made the assumption easy to repeat. The GPU disclosure in Optimise used the same `$289.70`. The gift-shop app page separated **Spent so far $72.32** from **Month-end forecast $136.02**, fixing the previous “This month” ambiguity. This is sufficient for a point estimate; a dated snapshot and optional traffic scenario would make it easier to use in a review.

### Iteration 2 — take the forecast and filtered requests to a spreadsheet · 7/10

Captured the actual CSV blobs generated by the two **Download CSV** buttons. `forecast.csv` contained the method, export timestamp, per-app rows and workspace total. `requests-1h-gift-shop-python-v2.4.csv` contained 42 data rows, matching the filtered count, with UTC timestamps, model IDs, pricing flags, status and cost. No spreadsheet import was run.

Both files put prose before the header, so consumers may not recognize the header automatically. Requests names the relative window and some filters in the filename, but the file does not record the exact UTC bounds, full filter set, or whether the 5,000-row cap truncated the export. Team allocation still has no source field; keep it out of scope until the data exists.

## Fix order

1. **Before demo — correct Connect’s undo sequence.** Say “Disconnect affected apps first, verify direct traffic, then delete the stack.” Show any app whose restoration is incomplete before advising deletion.
2. **Before demo — make the phone recovery path fit.** At 375 px, contain horizontal scrolling inside tables or use compact rows. Test Overview → hold → timeout → app recovery and Control with a budget drawer open. On timeout, move focus to the result or recovery link.
3. **Next — make Priya’s evidence reusable.** Give the Why result focus when opened from Alerts; pass the actual baseline/current UTC windows to Requests. Separate provider throttling from budget refusal in the recorded result.
4. **Next — make CSVs reconciliation-ready.** Keep the first row as the machine-readable header and carry export scope in structured metadata. Include exact UTC bounds, filters, and truncation. Test a capped window and import into a spreadsheet.
5. **Later — add allocation when source data exists.** Keep the current per-app forecast and export; defer team reporting and additional GPU views.

This pass did not exercise real AWS onboarding, production waiting-call counts, genuine backend timer enforcement, write actions, a complete screen-reader workflow, or every screen in light mode.
