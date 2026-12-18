package main

import (
	"fmt"
	"sort"
)

// Measured is what a cost test on the app's own calls found.
type Measured struct {
	Verdict          string   `json:"verdict"`
	Calls            int      `json:"calls"`
	SavingPct        float64  `json:"saving_pct"`
	LowPct           float64  `json:"low_pct"`
	HighPct          float64  `json:"high_pct"`
	SavingUSD        float64  `json:"saving_usd"`
	MonthlySavingUSD *float64 `json:"monthly_saving_usd"`
}

// Alternative is another model for an app's calls. Without Measured nothing is
// known about a saving, because models write answers of different lengths.
type Alternative struct {
	Model                string    `json:"model"`
	BreaksEvenAtLongerBy *float64  `json:"breaks_even_at_length"`
	Measured             *Measured `json:"measured"`
}

// Group is one app's calls on one model over the last days (see /v1/savings).
type Group struct {
	App          string       `json:"app"`
	Model        string       `json:"model"`
	Calls        float64      `json:"calls"`
	Unmeasured   float64      `json:"unmeasured"`
	Unpriced     float64      `json:"unpriced"`
	Hours        float64      `json:"hours"`
	CostUSD      float64      `json:"cost_usd"`
	InputTokens  float64      `json:"input_tokens"`
	CachedTokens float64      `json:"cached_tokens"`
	OutputTokens float64      `json:"output_tokens"`
	OutputUSD    float64      `json:"output_usd"`
	ReasoningUSD float64      `json:"reasoning_usd"`
	CutOff       float64      `json:"cut_off"`
	CutOffUSD    float64      `json:"cut_off_usd"`
	Best         *Alternative `json:"best"`
}

// Rec is one idea. Only a cheaper model carries a saving, so the savings of
// different ideas never overlap. All dollars come from the cost service.
type Rec struct {
	ID     string `json:"id"`
	App    string `json:"app"`
	Model  string `json:"model"`
	Kind   string `json:"kind"`
	Title  string `json:"title"`
	Detail string `json:"detail"`
	Basis  string `json:"basis"`
	Limit  string `json:"limit,omitempty"` // when the saving would not hold
	To     string `json:"to,omitempty"`    // model to try, if that is the idea
	// Over the calls looked at, and per month if there is a day of them.
	SavingUSD        *float64 `json:"saving_usd"`
	SavingPct        *float64 `json:"saving_pct"`
	MonthlySavingUSD *float64 `json:"monthly_saving_usd"`
}

// recommend turns the cost service's figures into ideas.
func recommend(groups []Group) []Rec {
	var recs []Rec
	for _, g := range groups {
		add := func(r Rec) {
			r.ID, r.App, r.Model = r.Kind+":"+g.App+"\x00"+g.Model, g.App, g.Model
			recs = append(recs, r)
		}
		if g.Unpriced > 0 {
			add(Rec{
				Kind: "unpriced", Title: "Add a price for " + g.Model,
				Detail: fmt.Sprintf("%.0f calls used a model with no known price, so they are missing from spend, budgets and forecasts.", g.Unpriced),
				Basis:  "Add the model's price per million tokens to config/prices.json.",
			})
		}
		if g.Unmeasured > 0 {
			add(Rec{
				Kind: "unmeasured", Title: "Some calls could not be measured",
				Detail: fmt.Sprintf("%.0f of %.0f calls ended without the provider saying how many tokens they used, for example because the app stopped listening. Your bill may be higher than shown.", g.Unmeasured, g.Unmeasured+g.Calls),
				Basis:  "Calls that reached the provider but returned no token usage.",
			})
		}
		if g.Calls == 0 {
			continue
		}
		if b := g.Best; b != nil && b.Measured != nil {
			m := b.Measured
			add(Rec{
				Kind: "cheaper_model", Title: "Switch to " + b.Model, To: b.Model,
				Detail:    fmt.Sprintf("That is $%.6f of the $%.6f the last %.0f calls cost. A switch moves all of this app's calls on this model.", m.SavingUSD, g.CostUSD, g.Calls),
				SavingUSD: &m.SavingUSD, SavingPct: &m.SavingPct, MonthlySavingUSD: m.MonthlySavingUSD,
				Basis: fmt.Sprintf("Measured by a cost test on %d of this app's calls; likely between %.0f%% and %.0f%% less.", m.Calls, m.LowPct, m.HighPct),
				Limit: "The test did not check the answers. Do that before you switch.",
			})
		} else if b != nil && b.BreaksEvenAtLongerBy != nil {
			add(Rec{
				Kind: "worth_testing", Title: "Worth testing: " + b.Model, To: b.Model,
				Detail: fmt.Sprintf("Its prices are lower, but a switch pays only if its answers, hidden reasoning included, stay under %.1f times as long as now. Models differ a lot in this, so we show no saving until you have tried it.", *b.BreaksEvenAtLongerBy),
				Basis:  "Each of these calls priced again on the new model, with nothing cached.",
			})
		}

		// Answers stopped at the length limit: paid for, but cut off.
		if g.Calls >= 5 && g.CutOff/g.Calls >= 0.2 {
			add(Rec{
				Kind: "cut_off_answers", Title: "Answers are being cut off",
				Detail: fmt.Sprintf("%.0f of %.0f answers (%.0f%%) stopped at the max_tokens limit; they cost $%.6f.", g.CutOff, g.Calls, 100*g.CutOff/g.Calls, g.CutOffUSD),
				Basis:  "Count of answers whose finish_reason was \"length\". Raise max_tokens if users need full answers, or ask for shorter answers in the prompt.",
			})
		}

		// The next two name the cost, not a saving: how much of it could go
		// depends on prompts, which never leave the customer's account.
		if g.CostUSD > 0 && g.OutputUSD/g.CostUSD >= 0.7 && g.OutputTokens/g.Calls >= 300 {
			detail := fmt.Sprintf("Answers are %.0f%% of this cost: $%.6f, about %.0f tokens each.", 100*g.OutputUSD/g.CostUSD, g.OutputUSD, g.OutputTokens/g.Calls)
			if g.ReasoningUSD > 0 {
				detail += fmt.Sprintf(" Hidden reasoning alone cost $%.6f.", g.ReasoningUSD)
			}
			add(Rec{
				Kind: "long_answers", Title: "Most of the cost is in the answers", Detail: detail,
				Basis: "Output tokens at the output price. Asking for shorter answers, or less reasoning effort, lowers this part.",
			})
		}
		if perCall := g.InputTokens / g.Calls; perCall >= 1000 && g.CachedTokens/g.InputTokens < 0.1 {
			add(Rec{
				Kind: "prompt_caching", Title: "Long prompts are rarely cached",
				Detail: fmt.Sprintf("Prompts average %.0f tokens and %.0f%% came from the cache. Input cost $%.6f.", perCall, 100*g.CachedTokens/g.InputTokens, g.CostUSD-g.OutputUSD),
				Basis:  "Cached input is far cheaper. Put the parts that never change (instructions, documents) first in every prompt.",
			})
		}
	}
	sort.SliceStable(recs, func(i, j int) bool {
		a, b := recs[i].SavingUSD, recs[j].SavingUSD
		if a == nil || b == nil {
			return a != nil && b == nil
		}
		return *a > *b
	})
	return recs
}
