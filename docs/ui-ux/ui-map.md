# UI map

How the product's UI fits together, as Mermaid diagrams. Screens and rules come from [plan.md](plan.md) and [design-system.md](design-system.md). GitHub and most editors render these diagrams.

## 1. App shell and screens

Every screen sits inside the same shell: sidebar on the left, header on top, page content below. The hold dialog can open over any page.

```mermaid
flowchart LR
  subgraph SHELL["App shell (every page)"]
    direction TB
    subgraph SIDEBAR["Sidebar"]
      direction TB
      N1["Overview"]
      N2["Control"]
      N3["Optimise"]
      N4["Requests"]
      N5["Alerts"]
      N6["Settings"]
      N7["Connect AWS / Connected ✓"]
    end
    subgraph HEADER["Header"]
      direction LR
      H1["Page title + breadcrumb"]
      H2["Time range"]
      H3["Live / Not updating"]
      H4["Alerts bell"]
      H5["Theme"]
    end
  end

  N1 --> S2["Overview /"]
  N2 --> S7["Control /control<br/>hold card · switch model · budgets"]
  N3 --> S8["Optimise /optimise"]
  N4 --> S10["Requests /requests"]
  N5 --> S11["Alerts /alerts"]
  N6 --> S12["Settings /settings"]
  N7 --> S5["Connect wizard /connect"]
  S2 -->|"click an app"| S9["App detail /apps/:app"]
  S9 -->|"view its requests"| S10
  S11 -->|"open alert"| S9
  H4 --> S11

  HOLD["Hold dialog<br/>Continue or stop?"]
  SHELL -.->|"an app enters holding"| HOLD

  classDef page fill:#eef2ff,stroke:#4f46e5,color:#1e1b4b
  classDef urgent fill:#fff7ed,stroke:#c2410c,color:#7c2d12
  class S2,S5,S7,S8,S9,S10,S11,S12 page
  class HOLD urgent
```

## 2. Overview page layout

General to specific, top to bottom: am I OK → what's the trend → why → the detail.

```mermaid
flowchart TB
  subgraph OVERVIEW["Overview page"]
    direction TB
    BANNER["Hold banner (only while an app is holding)<br/>support-bot: 12 calls waiting · 4:32 left · Decide"]

    subgraph KPIS["Row 1: KPI cards"]
      direction LR
      K1["Spend today<br/>$4.12 · ▲ 18% vs yesterday"]
      K2["Month-end forecast<br/>$96.40 · how calculated"]
      K3["Spend last hour<br/>$0.82 · 214 requests"]
      K4["Requests today<br/>3,912"]
    end

    STATUS["Row 2: Apps status strip<br/>app · mode badge · budget bar · switch-model card at 80%"]

    subgraph TREND["Row 3: Spend over time"]
      direction LR
      CHART["Area chart, cost per minute<br/>expected-range band · anomaly dots · warn and limit lines<br/>tabs: total / by model / by app / by user"]
      WHY["Why did cost change?<br/>AI explanation · checked badge · show the data"]
    end

    subgraph DETAIL["Row 4: Detail"]
      direction LR
      B1["Top models<br/>bars, top 5 + Other"]
      B2["Top apps and versions<br/>bars, top 5 + Other"]
    end

    REQS["Row 5: Latest requests (10 rows) → View all"]

    BANNER --> KPIS --> STATUS --> TREND --> DETAIL --> REQS
  end

  CHART -.->|"click anomaly → Explain"| WHY
  STATUS -.->|"click app"| APP["App detail"]
  REQS -.->|"View all"| LOG["Requests log"]
```

## 3. First-run journey (Connect wizard)

```mermaid
flowchart LR
  A["Landing / sign in"] --> B["Empty Overview<br/>No AI calls yet"]
  B --> C1
  subgraph WIZ["Connect wizard · stepper"]
    direction LR
    C1["1 AWS account<br/>account ID + region"] --> C2["2 Create stack<br/>one-click CloudFormation<br/>waits automatically"]
    C2 --> C3["3 Choose apps<br/>pre-ticked with reasons"]
    C3 --> C4["4 First call<br/>or send a test request"]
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
  Stopped --> Normal: Resume or new period

  Normal: Normal · green badge, check icon
  Warning: Warning · amber badge · switch-model card
  Holding: Holding · orange badge · hold dialog + banner + countdown
  Stopped: Stopped · red badge · Resume button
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
  UI->>Owner: Hold dialog: 12 calls waiting, 4:32 left, default = stop
  alt Owner chooses Continue +50%
    Owner->>UI: Continue
    UI->>Limit: raise limit (via control service)
    Limit->>Proxy: rules: support-bot = normal
    Proxy-->>App: held calls go through
    UI->>Owner: toast "Limit raised to $7.50"
  else Owner chooses Stop, or the timer runs out
    Owner->>UI: Stop calls
    UI->>Limit: stop (via control service)
    Limit->>Proxy: rules: support-bot = stopped
    Proxy-->>App: 429 aq_budget_reached
    UI->>Owner: badge shows Stopped, Resume available
  end
```
