package main

import (
	"fmt"
	"math"
	"sort"
)

// Request is one AI request, as returned by the cost service's /v1/requests.
type Request struct {
	App          string  `json:"app"`
	Version      string  `json:"version"`
	Model        string  `json:"model"`
	InputTokens  float64 `json:"input_tokens"`
	OutputTokens float64 `json:"output_tokens"`
	CachedTokens float64 `json:"cached_tokens"`
	CostUSD      float64 `json:"cost_usd"`
	Priced       bool    `json:"priced"`
	Status       int     `json:"status"`
	FinishReason *string `json:"finish_reason"`
	TestID       *string `json:"test_id"`
}

// Price is USD per 1 million tokens.
type Price struct {
	Input       float64  `json:"input"`
	Output      float64  `json:"output"`
	CachedInput *float64 `json:"cached_input"`
	// Percent off for requests that can wait (e.g. Bedrock Flex), if the model supports it.
	FlexDiscountPct *float64 `json:"flex_discount_pct"`
}

// Prices: provider -> model -> price.
type Prices map[string]map[string]Price

// Rec is one savings idea. Every amount is arithmetic on real requests;
// where an assumption is needed it is stated in Assumption.
type Rec struct {
	ID               string   `json:"id"`
	App              string   `json:"app"`
	Model            string   `json:"model"`
	Kind             string   `json:"kind"`
	Title            string   `json:"title"`
	Detail           string   `json:"detail"`
	MonthlySavingUSD *float64 `json:"monthly_saving_usd"`
	Basis            string   `json:"basis"`
	Assumption       string   `json:"assumption,omitempty"`
	To               string   `json:"to,omitempty"` // model to try, if that is the idea
}

func (p Prices) find(model string) (string, Price, bool) {
	for prov, models := range p {
		if pr, ok := models[model]; ok {
			return prov, pr, true
		}
	}
	return "", Price{}, false
}

func cost(p Price, in, out float64) float64 { return (in*p.Input + out*p.Output) / 1e6 }

func ptr(v float64) *float64 { return &v }

type group struct {
	app, model                        string
	n, truncated                      int
	in, out, cached, spent, truncCost float64
	priced                            bool
}

// recommend applies the savings rules to requests covering `days` days.
func recommend(reqs []Request, prices Prices, days float64) []Rec {
	if days <= 0 {
		days = 1
	}
	perMonth := 30.0 / days
	groups := map[string]*group{}
	var keys []string
	for _, r := range reqs {
		if r.Status >= 400 || r.TestID != nil { // copied calls are not the app's own
			continue
		}
		k := r.App + "\x00" + r.Model
		g, ok := groups[k]
		if !ok {
			g = &group{app: r.App, model: r.Model, priced: true}
			groups[k] = g
			keys = append(keys, k)
		}
		g.n++
		g.in += r.InputTokens
		g.out += r.OutputTokens
		g.cached += r.CachedTokens
		g.spent += r.CostUSD
		g.priced = g.priced && r.Priced
		if r.FinishReason != nil && *r.FinishReason == "length" {
			g.truncated++
			g.truncCost += r.CostUSD
		}
	}
	sort.Strings(keys)

	var recs []Rec
	for _, k := range keys {
		g := groups[k]
		prov, pr, known := prices.find(g.model)
		if !known || !g.priced {
			recs = append(recs, Rec{
				ID: "unpriced:" + k, App: g.app, Model: g.model, Kind: "unpriced",
				Title:  "Add a price for " + g.model,
				Detail: fmt.Sprintf("%d requests in this period used a model with no known price, so they are missing from spend, budgets and forecasts.", g.n),
				Basis:  "Add the model's price per million tokens to config/prices.json.",
			})
			continue
		}

		// 1. A cheaper model from the same provider.
		var best string
		var bestPrice Price
		for m, p := range prices[prov] {
			if m != g.model && p.Output < pr.Output && (best == "" || p.Output < bestPrice.Output) {
				best, bestPrice = m, p
			}
		}
		if best != "" {
			saving := (cost(pr, g.in, g.out) - cost(bestPrice, g.in, g.out)) * perMonth
			recs = append(recs, Rec{
				ID: "cheaper:" + k, App: g.app, Model: g.model, Kind: "cheaper_model",
				To:               best,
				Title:            "Switch to " + best,
				Detail:           fmt.Sprintf("Same %d requests on %s would have cost less.", g.n, best),
				MonthlySavingUSD: ptr(saving),
				Basis:            fmt.Sprintf("(this period's tokens priced at %s minus at %s) × %.1f", g.model, best, perMonth),
				Assumption:       "The cheaper model gives answers that are good enough; check quality before switching.",
			})
		}

		// 2. Answers stopped at the length limit: paid for, but cut off.
		if g.n >= 5 && float64(g.truncated)/float64(g.n) >= 0.2 {
			recs = append(recs, Rec{
				ID: "truncated:" + k, App: g.app, Model: g.model, Kind: "cut_off_answers",
				Title: "Answers are being cut off",
				Detail: fmt.Sprintf("%d of %d answers (%.0f%%) stopped at the max_tokens limit; they cost $%.6f in this period.",
					g.truncated, g.n, 100*float64(g.truncated)/float64(g.n), g.truncCost),
				Basis: "Count of answers whose finish_reason was \"length\". Raise max_tokens if users need full answers, or ask for shorter answers in the prompt.",
			})
		}

		// 3. Output-heavy spend: shorter answers save the most.
		outCost := g.out * pr.Output / 1e6
		if total := cost(pr, g.in, g.out); total > 0 && outCost/total >= 0.7 && g.out/float64(g.n) >= 300 {
			recs = append(recs, Rec{
				ID: "shorter:" + k, App: g.app, Model: g.model, Kind: "shorter_answers",
				Title:            "Ask for shorter answers",
				Detail:           fmt.Sprintf("%.0f%% of this spend is output tokens (about %.0f per answer).", 100*outCost/total, g.out/float64(g.n)),
				MonthlySavingUSD: ptr(0.25 * outCost * perMonth),
				Basis:            fmt.Sprintf("25%% of output cost × %.1f", perMonth),
				Assumption:       "Answers could be 25% shorter without losing what users need.",
			})
		}

		// 4. Long prompts that are rarely cached.
		if pr.CachedInput != nil && g.in/float64(g.n) >= 1000 && g.cached/math.Max(g.in, 1) < 0.1 {
			saving := 0.5 * g.in * (pr.Input - *pr.CachedInput) / 1e6 * perMonth
			recs = append(recs, Rec{
				ID: "cache:" + k, App: g.app, Model: g.model, Kind: "prompt_caching",
				Title:            "Reuse the start of long prompts (prompt caching)",
				Detail:           fmt.Sprintf("Prompts average %.0f tokens and only %.0f%% were served from cache.", g.in/float64(g.n), 100*g.cached/math.Max(g.in, 1)),
				MonthlySavingUSD: ptr(saving),
				Basis:            fmt.Sprintf("half of input tokens × (input price − cached price) × %.1f", perMonth),
				Assumption:       "Half of each prompt is the same every time (instructions, documents) and can be cached.",
			})
		}

		// 5. Discounted tier for requests that can wait (e.g. Bedrock Flex).
		if pr.FlexDiscountPct != nil && *pr.FlexDiscountPct > 0 {
			recs = append(recs, Rec{
				ID: "flex:" + k, App: g.app, Model: g.model, Kind: "flex_tier",
				Title:            fmt.Sprintf("Use the %.0f%%-off tier for requests that can wait", *pr.FlexDiscountPct),
				Detail:           "This model offers a cheaper tier for work that is not time-critical.",
				MonthlySavingUSD: ptr(g.spent * *pr.FlexDiscountPct / 100 * perMonth),
				Basis:            fmt.Sprintf("this period's spend × %.0f%% × %.1f", *pr.FlexDiscountPct, perMonth),
				Assumption:       "All of these requests could wait; only part usually can.",
			})
		}
	}
	sort.SliceStable(recs, func(i, j int) bool {
		a, b := recs[i].MonthlySavingUSD, recs[j].MonthlySavingUSD
		if a == nil || b == nil {
			return a != nil && b == nil
		}
		return *a > *b
	})
	return recs
}
