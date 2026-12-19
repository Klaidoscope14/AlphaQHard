> Kept as a record. It describes the dashboard as it was on 18 Dec 2026; later changes are in [ux-changes-log.md](ux-changes-log.md).

# Persona walkthrough, second pass

**Date:** 18 Dec 2026, evening
**Start URL:** `http://localhost:3000/`
**Build:** sample data, live UI. New since the first walk: Requests, Alerts, app pages, a production-impact box on Connect, a switch-model dialog, budget presets, and a forecast that matches across pages.
**This file replaces the earlier report.** The first pass started at `/connect` on the older UI.

Scores are out of 10 for that person’s job on that screen. They are not interview results. The personas are still the hypotheses in [personas.md](personas.md).

| Score | Meaning |
|---|---|
| 9–10 | They finish without thinking about the tool |
| 7–8 | They finish, with small friction |
| 5–6 | They finish only if they dig or already trust it |
| 3–4 | They misread a number, or leave the job half done |
| 1–2 | Blocked, or the screen would make them refuse the product |

**Now** = before the 20 Dec demo. **Next** = real quality, not required to survive a recording. **Later** = Farhan’s export and anything with no data yet.

---

## Scorecard

| Screen | Priya | Maya | Farhan |
|---|---:|---:|---:|
| Overview `/` | 7 | 8 | 7 |
| Hold sheet | 7 | 7 | 3 |
| App page `/apps/[app]` | 7 | 8 | 6 |
| Requests `/requests` | 6 | 5 | 4 |
| Alerts `/alerts` | 5 | 5 | 3 |
| Control `/control` | 7 | 7 | 4 |
| Optimise `/optimise` | 6 | 7 | 6 |
| Connect `/connect` | 7 | 3 | 2 |
| **Overall** | **6.5** | **7** | **5** |

The overall numbers are lower than the best screens because one failure cuts across all of them: **when the hold timer hit zero, the product stopped the app and kept asking Maya to decide.**

---

## What to change first

### Now

1. **When the timer runs out, say so and retire the alert.** support-bot’s five minutes elapsed while the phone sheet was open. The sheet closed with no “time ran out.” The app card correctly became **Stopped** (“New calls get a budget error. Raise limit to $7.50 and resume”). The banner on every page still said “New AI calls are on hold: continue or stop?” and **Decide now** did nothing. A manager who looks up from a meeting will think calls are still waiting.
2. **Put the waiting-call count on the sheet.** The alert used to imply a queue. The sheet now says “your customers see a slower answer until you decide,” which is the right kind of sentence, and it never says how many calls are waiting. Requests filtered to support-bot + “Refused by a budget” returned **0 requests** during the hold. Priya cannot find the queue the banner is about.
3. **Format the hold amount.** The banner reads `day AI budget ($5.000000)`. That string is hardcoded in the sample alert. It is the first number a judge sees. Use `$5.00`.
4. **Do not lead Connect with a dead crisis.** AWS is not connected in this sample server, and Overview is already full of spend. Priya opening Connect to do her job first sees three alerts, including a Decide button that no longer works.

### Next

5. **“This month $136.02” on the app page is the month-end forecast, not money already spent.** The line under it says `$72.32 so far`. Farhan will quote the big number. Label it “Month-end forecast.”
6. **Three banners on every page, including the one you came to act on.** On a phone they truncate to “gift-shop-python ha…” and “spends 4…”. Keep the hold. Let the spike and the 82% warning live on the app card and in Alerts.
7. **Requests copy.** The summary said `1 requests · $0.00075 · 1 errors`. Pluralise. A row’s version chip filters the table; it does not open the call. Priya still cannot see latency or the raw error body.
8. **Spike settings are still an engineer form** at the bottom of Control: “Bayesian change-point detection” and `App (* = every app)`. The budget form above it is now in Maya’s language. Move the spike form to match, or hide it.
9. **Alerts is the same three banners again**, with Dismiss. No day grouping, no “what happened after.” After the timeout there was no “stopped by the timer” row.

### Later

10. **No CSV, no team, no Settings.** Farhan can read the forecast table and cannot take it. `/settings` does not exist. Theme still follows the OS only.
11. **Caching idea on Optimise has no dollar figure**, so both Maya and Farhan skip it. That is fine until there is a number.

---

## What already improved (do not undo)

Checked in the browser this pass:

- Overview opens with a sentence: “support-bot needs your decision. gift-shop-python is at 82% of its budget. 1 other app is within budget.”
- Tokens are `35.5M`, not Indian digit groups. The figure fits a phone card.
- Forecast card expands to the method and a per-app table. gift-shop `$72.32 + $4.90/day`, support-bot `$61.35 + $3.80/day`, image-tagger `$24.73 + $1.40/day`, total **$289.70**. The rows add up.
- The chart shades the gift-shop spike and links **Why?**
- **See why** on the spike alert opens the checked v2.4 sentence without a treasure hunt. Tool names are gone. It says “Each row below opens its calls.”
- App page for gift-shop leads with “Release v2.4 costs $0.0013 per call, up 107% from v2.3” and a v2.3 vs v2.4 table.
- Switch model is a real dialog: now / after, 75% and 72%, “without a deploy,” “you can undo,” **Switch model** / **Not now**. Optimise links to “Review the switch on Control.”
- Stop asks in the page: “Stop all AI calls from image-tagger? New calls get a budget error until you resume.” Cancel works. I cancelled.
- New budget has Daily $5 / Daily $50 / Monthly $500 and a preview sentence in plain language. Wait time is minutes.
- Connect leads with “What this changes in production”: one setting, proxy in your account, if the budget service can’t be reached the proxy keeps the last rules or lets calls through, a stopped call is HTTP 429 `aq_budget_reached`, undo is disconnect or delete the stack. A 5-digit account id, after leaving the field, says “Enter all 12 digits.”
- GPU prices are behind **Show**, and they quote **$289.70**, “same figure as on Overview.”
- The developer banner is gone. Sample mode is a quiet “Showing sample data” under the nav.
- Hold sheet on a phone: full-width Continue and Stop, default called out, “Stopped calls get a budget error.”

---

## Platform Priya

She will not put a proxy in the request path until she knows production survives it, and she wants a trace from a surprise bill to an app, a release, and a model.

### Iteration 1 — she is dropped on Overview, not Connect

AWS shows **Connect AWS**. The page is already full of live cost. For a first visit that is a contradiction: either this is sample data (the sidebar says so, in small type) or something is already metering her account. She reads the production box only if she chooses Connect. On Overview she does not see “fail open.”

The three alerts sit above that choice. The top one asks her to decide a hold for an app she has not connected. **Decide now** is the loudest control on the setup page.

She does open Connect. The production box is the paragraph she was missing:

- one setting changes, the AI address, proxy stays in her account
- if the budget service is unreachable, last rules or every call through
- at the limit, calls wait up to 5 minutes; a stop is 429 `aq_budget_reached`
- undo is disconnect or delete the stack

That is enough for a design review, with one gap: it does not list the IAM actions or the bucket. “A permission role” from the old step-2 copy is no longer on the first screen. Step 2 still says only “After step 1.”

A short account id is handled. `12345`, then leaving the field: “Enter all 12 digits of the AWS account ID.” Continue stays disabled until then.

**This pass: 7/10.** She can explain the blast radius. She should not have to walk through a stale hold to get there.

### Iteration 2 — “why did it get expensive, and show me the calls”

From Overview, **See why** scrolls to the explanation. The sentence is the one she wants: gift-shop-python v2.4, same request rate, input tokens from about 900 to 3,400, cost per request from $0.00026 to $0.00098. The table under it still rounds badly (`$0.01` next to `$0.009`).

The app page is the trace. v2.3: 540 calls, 951 tokens, $0.00061. v2.4: 192 calls, 3,411 tokens, $0.0013, +107%. Latest calls say **OK**, not a fake error. Models are shortened (`deepseek-v4-0925`).

Requests has filters that work and stay in the URL: app, version, model, result (OK / Refused by a budget / Errors), last hour / 6h / 24h. Filtering support-bot to Errors found one **Error 502** at 19:48. Filtering the same app to “Refused by a budget” during an active hold found **nothing**. If hold means “customers are waiting,” those calls are not in the log. If hold means “nothing has been refused yet,” the banner should not sound like a queue she can open.

Clicking `v1.9` on a row sets the version filter. It does not expand tokens, latency, or the 502 body.

**This pass: 6/10.** The release story is solid. The hold is not traceable.

### Iteration 3 — return, phone, and the timer

She comes back after the timer. The card says Stopped and offers “Raise limit to $7.50 and resume.” The banner still says the calls are on hold. She clicks **Decide now**. Nothing opens. She cannot tell whether production is waiting, stopped, or both.

On a 390px screen, Optimise does not scroll sideways. The alert text does not fit, so she cannot read the v2.4 cause without opening the page. Spike settings remain `*` and a probability model, under an otherwise plain Control page.

There is still no Settings page for the connected account, the role, or disconnect-the-account. Per-app disconnect still uses a browser confirm (`Point {name} back at its own AI address?`).

**This pass: 5/10.** The stopped state on the card is clear. The banner contradicts it.

### Priya, in order

| | Change | Priority |
|---|---|---|
| 1 | Timer expiry clears the hold alert and writes “Stopped because nobody answered” | Now |
| 2 | Held or refused calls show up under “Refused by a budget,” with a count that matches the sheet | Now |
| 3 | `$5.00`, not `$5.000000` | Now |
| 4 | IAM / bucket list on the Connect production box, one line | Next |
| 5 | Row click shows latency and the error body | Next |
| 6 | Spike threshold in the same plain language as budgets | Next |

---

## Manager Maya

She looks between meetings. She decides continue or stop. She wants the release that made it expensive, in one glance.

### Iteration 1 — five seconds on Overview

With the hold already deferred (this browser had previously chosen Decide later), she gets the page rather than a modal. The sentence under the title is the five-second answer. The app strip matches it: support-bot **On hold** 100%, gift-shop **Warning** 82%, image-tagger **Normal** 20%. Spend today $10.10, last hour $1.98, forecast $289.70 with the assumption on the card, tokens 35.5M.

The chart shows the spike in red with a caption: shaded, gift-shop, 4.3×, and **Why?** She does not have to know the product to find the cause. **See why** loads the v2.4 paragraph in place.

Three banners still compete with that sentence. On a laptop she can read them. They are specific, which is better than a red dot. They are also one more than she will keep reading after a week.

**This pass: 8/10.**

### Iteration 2 — the decision, on a phone, including the timer

The sheet, opened from Control at 390px:

- “On hold,” daily budget, “support-bot reached its budget”
- “$5.00 of $5.00 spent. New AI calls from support-bot are waiting; your customers see a slower answer until you decide.”
- Countdown, “If nobody decides, calls **stop**. That is your default. Stopped calls get a budget error.”
- +25 / +50 / +100 / Custom, +50% selected, **Continue · raise to $7.50**
- **Stop calls** full width under it
- **Decide later**

That is the right dialog for her quote about losing a feature rather than the quarter’s budget. Two holes:

- No count of waiting calls, so “slower answer” has no scale.
- The countdown reached **0:02** while she (this pass) was reading it. The sheet then vanished. There was no “The default ran. support-bot is stopped.” The next screen still offered **Decide now**.

Control no longer has a second set of Continue/Stop dollars under the card. It says **Decide**, and after the timeout **Raise limit to $7.50 and resume**. That split is right. The banner did not follow it.

**This pass: 7/10** for the sheet, **3/10** for the minute after the timer.

### Iteration 3 — which release, and will she set a budget

gift-shop’s page answers “which release?” in the first banner on that page: v2.4, +107% per call, 3,411 tokens vs 951. She can open “See its calls.” She does not need Explain for this.

**Review switch** tells her the model change is immediate, reversible, and may change answer quality. She can press Not now. I did. Optimise repeats the same saving at ~$61/month and points back to that dialog, plus ~$38/month for trimming the v2.4 prompt. The cache card has no saving, so she ignores it.

**New budget** is hers: presets, “Hold calls and ask me,” “if I don’t answer in 5 min, stop,” and a sentence that previews the rule before save. She never sees Cedar or “300s.” The form was open underneath the hold sheet on the phone, which is correct (the hold covers it) and means she must finish the decision before she can save. Good.

Spike alerts under the budgets are still not her screen.

**This pass: 8/10.**

### Maya, in order

| | Change | Priority |
|---|---|---|
| 1 | Timer outcome is a sheet or a one-line result: “Nobody answered. support-bot is stopped. Resume?” Remove Decide now | Now |
| 2 | “12 calls waiting” on the sheet, same number as the log | Now |
| 3 | On a phone, one alert (the hold). The v2.4 cause is already on the app page | Next |
| 4 | Rename nothing else on the budget form. It is in her language | — |

---

## FinOps Farhan

He needs a forecast he can defend and a breakdown he can take into a review. He still has no screen of his own. He uses Overview, the app page, and Optimise.

### Iteration 1 — “what will we spend, and how did you get it?”

He taps the forecast. It opens:

> spent this month, plus the average spend per day over the last 72 hours, times the 13 days left. It assumes that rate holds.

| App | Spent so far | Per day | Month-end |
|---|---:|---:|---:|
| gift-shop-python | $72.32 | $4.90 | $136.02 |
| support-bot | $61.35 | $3.80 | $110.75 |
| image-tagger | $24.73 | $1.40 | $42.93 |
| All apps | $158.40 | $10.10 | $289.70 |

The columns add up. The card says the assumption. He cannot click a row through to the calls from that table (app names on Overview’s other tables do link). He cannot copy it as CSV.

**This pass: 7/10.**

### Iteration 2 — “does the other page agree?”

Optimise, GPU section, after **Show**: “Month-end forecast: **$289.70** ($10.10 a day at the recent rate; same figure as on Overview).” The contradiction from the first walk ($212.40) is gone. The GPU conclusion (“paying per request is cheaper than $715/month”) now uses the same forecast, and it is labelled sample prices.

The app page then says **This month $136.02** for gift-shop. That is the month-end column, not “spent this month” ($72.32). He will paste the wrong number into a slide if he skims.

**This pass: 6/10.**

### Iteration 3 — “allocate it, and send it to finance”

No owner, no team, no cost centre. Connect discovers Lambda functions. Budgets are per app name. There is no export on Overview, the app page, Requests, or Optimise. He can filter Requests and still cannot download. He would ask Priya for a spreadsheet.

The by-model and by-release tables are the allocation he can do today, at app level only.

**This pass: 4/10.**

### Farhan, in order

| | Change | Priority |
|---|---|---|
| 1 | App page: the big number is “Month-end forecast,” and “spent so far” is the other figure, equal weight | Next |
| 2 | Forecast rows link to the app page | Next |
| 3 | CSV of the forecast table and of Requests | Later |
| 4 | Team or owner only when the data has one | Later |

---

## Extra passes

These are not new target users. They are the two moments the three personas hit harder than a happy path.

### The minute the timer hits zero (Maya, on a phone, between meetings)

Done live. Countdown visible at 0:02. Sheet closed. No result. Banner kept the old ask. **Decide now** inert. Card said Stopped and offered resume at $7.50. This is the highest-severity bug in the pass, because the product did the dangerous thing (stop) and then hid that it had done it.

### Someone reading Connect before they will allow the install (Priya’s security reviewer)

They get a straight list: what changes, where it runs, what happens if you are down, what a stop looks like on the wire, how to undo. They do not get the IAM policy or a link to the template. They will ask for that in the review. They will also refuse to review it while a false “decide now” sits on top of the page.

---

## Demo order with this build

1. Start on Overview. Read the one-line status and the app strip.
2. Open the hold sheet **before** the sample timer dies. Say the default out loud. Continue, and show the new limit. If the timer has already fired, resume from the Stopped card and do not click the banner.
3. Open gift-shop. Read the v2.4 line and the release table.
4. If asked about install, open Connect and read “What this changes in production.” Do not start from Connect while the stale hold banner is up.
5. Open the forecast. Do not call the app page’s “This month” number a spend figure.

---

## What I could not verify

- A real CloudFormation wait, a real IAM diff, or a live proxy. The fail-open sentence is what the UI claims. I did not prove the proxy does it.
- Keyboard-only completion and a screen reader pass.
- Light mode on every page. The walk was dark, matching the OS.
- Connect steps 2–4 end to end. Step 1 validation was checked. I did not create a stack in this pass.
- I cancelled Stop and Not now. I did not press Switch model or Save budget.

**State left behind:** the sample hold for support-bot **timed out**. Status is `stopped`, `resolved_by: timeout`. The running server still shows that until it is restarted. The hold banner was still on screen after the timeout.
