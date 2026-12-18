package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

// Benchmark is a published speed test of one model on one kind of server.
type Benchmark struct {
	Server       string  `json:"server"`
	InstanceType string  `json:"instance_type"`
	Engine       string  `json:"engine"`
	TotalPerS    float64 `json:"total_tokens_per_s"`
	OutputPerS   float64 `json:"output_tokens_per_s"`
	Source       string  `json:"source"`
	Read         string  `json:"read"`
}

// SelfHost compares paying per call with renting a server for the model an app
// uses most. Without a published speed and a matching price, only Reason is set.
type SelfHost struct {
	Model string `json:"model"`
	// "api_cheaper", "server_cheaper", "below_break_even", or "" for no verdict.
	Verdict string `json:"verdict"`
	Reason  string `json:"reason"`

	Benchmark      *Benchmark `json:"benchmark,omitempty"`
	USDPerMonth    float64    `json:"usd_per_month,omitempty"`
	CostPerCall    float64    `json:"cost_per_call_usd,omitempty"`
	BreakEvenCalls float64    `json:"break_even_calls,omitempty"` // a month
	MostCalls      float64    `json:"most_calls,omitempty"`       // one server, a month, at the published speed
	CallsPerMonth  *float64   `json:"calls_per_month,omitempty"`  // now; nil until there is a day of calls
}

func loadBenchmarks(path string) (map[string]Benchmark, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var all map[string]json.RawMessage
	if err := json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	out := map[string]Benchmark{}
	for model, r := range all {
		if strings.HasPrefix(model, "_") {
			continue // comments
		}
		var b Benchmark
		if err := json.Unmarshal(r, &b); err != nil {
			return nil, err
		}
		out[model] = b
	}
	return out, nil
}

// compareSelfHost looks at the model with the highest cost across all apps.
func compareSelfHost(groups []Group, benchmarks map[string]Benchmark, cards []GPUCard, region string) SelfHost {
	totals := map[string]*Group{}
	var top *Group
	for _, g := range groups {
		t, ok := totals[g.Model]
		if !ok {
			t = &Group{Model: g.Model}
			totals[g.Model] = t
		}
		t.Calls += g.Calls
		t.CostUSD += g.CostUSD
		t.InputTokens += g.InputTokens
		t.OutputTokens += g.OutputTokens
		t.Hours = max(t.Hours, g.Hours)
		if top == nil || t.CostUSD > top.CostUSD {
			top = t
		}
	}
	if top == nil || top.Calls == 0 || top.CostUSD <= 0 {
		return SelfHost{Reason: "There are no paid calls yet to compare with."}
	}
	out := SelfHost{Model: top.Model}
	b, ok := benchmarks[top.Model]
	if !ok {
		out.Reason = "We know of no published speed test for this model, so we cannot say what a server would handle."
		return out
	}
	out.Benchmark = &b
	for _, c := range cards {
		if c.InstanceType == b.InstanceType {
			out.USDPerMonth = c.USDPerMonth
		}
	}
	if out.USDPerMonth == 0 {
		out.Reason = fmt.Sprintf("The published speed test used %s. We have no AWS on-demand price for that server (%s) in %s, so there is nothing fair to compare.", b.Server, b.InstanceType, region)
		return out
	}
	in, answer := top.InputTokens/top.Calls, top.OutputTokens/top.Calls
	perS := b.TotalPerS / (in + answer)
	if answer > 0 {
		perS = min(perS, b.OutputPerS/answer)
	}
	out.CostPerCall = top.CostUSD / top.Calls
	out.BreakEvenCalls = out.USDPerMonth / out.CostPerCall
	out.MostCalls = perS * HoursPerMonth * 3600
	if top.Hours >= 24 {
		n := top.Calls * HoursPerMonth / top.Hours
		out.CallsPerMonth = &n
	}
	switch {
	case out.BreakEvenCalls > out.MostCalls:
		out.Verdict, out.Reason = "api_cheaper", "Paying per call is cheaper, even with the server busy all month."
	case out.CallsPerMonth == nil:
		out.Reason = "A server could pay off at high volume. We need a day of calls to know yours."
	case *out.CallsPerMonth > out.BreakEvenCalls:
		out.Verdict, out.Reason = "server_cheaper", "At your volume a server could be cheaper. Running it is extra work that this does not count."
	default:
		out.Verdict, out.Reason = "below_break_even", "Paying per call is cheaper at your volume."
	}
	return out
}
