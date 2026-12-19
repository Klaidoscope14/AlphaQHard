# UI map

How the product's UI fits together, as Mermaid diagrams. Screens and rules come from [plan.md](plan.md) and [design-system.md](design-system.md). GitHub and most editors render these diagrams.

## 1. Screens

Every screen has the same sidebar on the left and the page next to it. On a phone the sidebar becomes a row at the top. The question "raise the budget or stop?" can open over any page.

```mermaid
flowchart LR
  subgraph SIDEBAR["Sidebar"]
    direction TB
    N1["Overview"]
    N2["Control"]
    N3["Requests"]
    N4["Alerts"]
    N5["Optimise"]
    N6["Settings"]
    N7["Connect AWS"]
  end

  N1 --> S1["Overview /overview<br/>am I fine?"]
  N2 --> S2["Control /control<br/>what are my limits?"]
  N3 --> S3["Requests /requests<br/>every AI call"]
  N4 --> S4["Alerts /alerts<br/>needs you · for your information"]
  N5 --> S5["Optimise /optimise<br/>how do I pay less?"]
  N6 --> S6["Settings /settings<br/>alerts, team, prices"]
  N7 --> S7["Connect /connect"]
  S1 -->|"click an app"| S8["One app /apps/:app"]
  S8 -->|"its calls"| S3
  S4 -->|"one button per alert"| S2
  S5 -->|"switch"| S2

  HOLD["Raise the budget,<br/>or stop the calls?"]
  SIDEBAR -.->|"an app used up its budget"| HOLD
```

## 2. Overview, top to bottom

```mermaid
flowchart TB
  SET["Set-up: 3 of 4 done · next step<br/>only until it is finished"] --> MSG["One message with one button<br/>Decide · See why · Open app"]
  MSG --> APPS["Your apps<br/>spent of budget, bar, status in words"]
  APPS --> NUM["Spent today · Spent this month · Likely by month end"]
  NUM --> CHART["Last hour, chart<br/>Why did it go up?"]
  CHART --> DET["Details, closed<br/>models · versions · conversations · usual spending"]
  DET --> CALLS["Latest 5 AI calls"]
  CHART -.->|"asked"| WHY["Explanation under the chart<br/>numbers first, then the AI's words"]
```

## 3. First visit

```mermaid
flowchart LR
  A["Public website"] -->|"Try the demo"| DEMO["Sample shop, look only"]
  A -->|"Create account"| B["Overview, empty"]
  B --> C1
  subgraph WIZ["Connect"]
    direction LR
    C1["1 AWS account number"] --> C2["2 Create the stack in AWS<br/>the page waits by itself"]
    C2 --> C3["3 Tick your AI apps<br/>likely ones are ticked, with the reason"]
    C3 --> C4["4 First AI call arrives"]
  end
  C4 --> D["Overview with live cost"]
```

## 4. Budget states and what the UI shows

```mermaid
stateDiagram-v2
  [*] --> Normal
  Normal --> Warning: spend ≥ warn %
  Warning --> Normal: new day or limit raised
  Warning --> Holding: spend ≥ 100%, at-limit = hold
  Warning --> Stopped: spend ≥ 100%, at-limit = stop
  Holding --> Normal: Continue (limit raised)
  Holding --> Stopped: Stop, or timeout with default = stop
  Stopped --> Normal: started again, or new period

  Normal: Normal · green
  Warning: Nearly used up · amber
  Holding: Waiting for you · orange · question with a countdown
  Stopped: Stopped · red · Start again
```

## 5. Hold decision sequence

```mermaid
sequenceDiagram
  autonumber
  participant App as Customer app
  participant Proxy
  participant Limit as Limit service
  participant UI as Dashboard
  actor Owner

  Limit->>Proxy: rules: support-bot = holding until 14:35
  App->>Proxy: AI call
  Proxy-->>App: (call waits)
  Limit->>UI: alert: limit_hold
  UI->>Owner: Question: 12 calls are waiting, 4:32 left, no answer = stop
  alt Owner raises the budget by 50%
    Owner->>UI: Continue
    UI->>Limit: raise limit (via control service)
    Limit->>Proxy: rules: support-bot = normal
    Proxy-->>App: held calls go through
    UI->>Owner: "support-bot continues. New budget: $7.50"
  else Owner chooses Stop, or the timer runs out
    Owner->>UI: Stop calls
    UI->>Limit: stop (via control service)
    Limit->>Proxy: rules: support-bot = stopped
    Proxy-->>App: 429 aq_budget_reached
    UI->>Owner: card shows Stopped, with Start again
  end
```
