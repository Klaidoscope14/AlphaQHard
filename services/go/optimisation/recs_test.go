package main

import (
	"math"
	"testing"
)

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func find(recs []Rec, kind string) *Rec {
	for i := range recs {
		if recs[i].Kind == kind {
			return &recs[i]
		}
	}
	return nil
}

func TestOnlyACheaperModelCarriesASaving(t *testing.T) {
	month, longer := 3.16, 2.2
	g := Group{App: "shop", Model: "big", Calls: 10, CostUSD: 2, InputTokens: 20_000, OutputTokens: 9_000, OutputUSD: 1.6, ReasoningUSD: 1.1, CutOff: 4, CutOffUSD: 0.8, Unmeasured: 2,
		Best: &Alternative{Model: "small", BreaksEvenAtLongerBy: &longer, Measured: &Measured{Verdict: "cheaper", Calls: 30, SavingUSD: 1.1, SavingPct: 55, LowPct: 40, HighPct: 60, MonthlySavingUSD: &month}}}
	recs := recommend([]Group{g})
	if r := recs[0]; r.Kind != "cheaper_model" || *r.SavingUSD != 1.1 || *r.MonthlySavingUSD != month || r.To != "small" {
		t.Fatalf("the saving must be the cost service's own figure, first: %+v", r)
	}
	// Not tried yet: worth testing, with no figure.
	g.Best = &Alternative{Model: "small", BreaksEvenAtLongerBy: &longer}
	recs = recommend([]Group{g})
	if find(recs, "cheaper_model") != nil {
		t.Error("a saving nobody measured")
	}
	for _, kind := range []string{"worth_testing", "cut_off_answers", "long_answers", "prompt_caching", "unmeasured"} {
		if r := find(recs, kind); r == nil || r.SavingUSD != nil || r.MonthlySavingUSD != nil {
			t.Errorf("%s: want a note without a saving, got %+v", kind, r)
		}
	}
}

func TestNoIdeaWithoutASaving(t *testing.T) {
	if recs := recommend([]Group{{App: "shop", Model: "big", Calls: 10, CostUSD: 1, InputTokens: 10, OutputTokens: 10}}); len(recs) != 0 {
		t.Fatalf("got %+v", recs)
	}
}

func TestUnpricedModelGetsAPriceReminderOnly(t *testing.T) {
	recs := recommend([]Group{{App: "shop", Model: "glm", Unpriced: 3}})
	if len(recs) != 1 || recs[0].Kind != "unpriced" {
		t.Fatalf("got %+v", recs)
	}
}

func TestSelfHostNeedsASpeedTestAndAPrice(t *testing.T) {
	benchmarks, err := loadBenchmarks("../../../config/gpu-benchmarks.json")
	if err != nil {
		t.Fatal(err)
	}
	const ds = "deepseek-ai/deepseek-v4.1-flash-1017"
	// A million calls of 1,000 in and 300 out: $205 at today's prices.
	calls := func(hours float64) []Group {
		return []Group{{Model: ds, Calls: 1e6, InputTokens: 1e9, OutputTokens: 3e8, CostUSD: 205, Hours: hours}, {Model: "x", Calls: 1, CostUSD: 1}}
	}
	server := func(usdPerHour float64) []GPUCard {
		return []GPUCard{{InstanceType: "p6-b200.48xlarge", USDPerMonth: usdPerHour * HoursPerMonth}}
	}
	for _, c := range []struct {
		name    string
		groups  []Group
		cards   []GPUCard
		verdict string
	}{
		{"no calls", nil, server(60), ""},
		{"no speed test", []Group{{Model: "x", Calls: 1, CostUSD: 1, InputTokens: 1}}, server(60), ""},
		{"no price for that server", calls(730), []GPUCard{{InstanceType: "p5.48xlarge", USDPerMonth: 48_216}}, ""},
		// At most 16,282/300 = 54.3 calls a second, worth $40 an hour.
		{"dearer even when full", calls(730), server(60), "api_cheaper"},
		{"AWS's Mumbai price on 18 Dec 2026", calls(730), server(160.64525), "api_cheaper"},
		{"too few calls", calls(730), server(20), "below_break_even"},
		{"enough calls", calls(10 * 24), server(0.5), "server_cheaper"},
		{"volume not known yet", calls(3), server(20), ""},
	} {
		if got := compareSelfHost(c.groups, benchmarks, c.cards, "ap-south-1"); got.Verdict != c.verdict || got.Reason == "" {
			t.Errorf("%s: got %+v", c.name, got)
		}
	}
	got := compareSelfHost(calls(730), benchmarks, server(20), "ap-south-1")
	if !near(got.BreakEvenCalls/(20*730/0.000205), 1) || !near(got.MostCalls/(16282.0/300*730*3600), 1) {
		t.Fatalf("got %+v", got)
	}
}

func TestParseCardAndQuota(t *testing.T) {
	raw := `{"product":{"attributes":{"instanceType":"g6.xlarge","gpu":"1","gpuMemory":"24 GB","vcpu":"4","memory":"16 GiB"}},
	"terms":{"OnDemand":{"x":{"priceDimensions":{"y":{"unit":"Hrs","pricePerUnit":{"USD":"0.9664000000"}}}}}}}`
	c, ok := parseCard(raw)
	if !ok || c.InstanceType != "g6.xlarge" || !near(c.GPUs, 1) || !near(c.USDPerMonth, 0.9664*730) || c.QuotaGroup != "G and VT" {
		t.Fatalf("got %+v", c)
	}
	frac, _ := parseCard(`{"product":{"attributes":{"instanceType":"g6f.large","gpu":"0.125","vcpu":"2"}},"terms":{"OnDemand":{"x":{"priceDimensions":{"y":{"unit":"Hrs","pricePerUnit":{"USD":"0.2426"}}}}}}}`)
	if !near(frac.GPUs, 0.125) {
		t.Fatalf("fractional GPU read as %v", frac.GPUs)
	}
	cards := []GPUCard{c, {InstanceType: "p5.48xlarge", VCPUs: 192, QuotaGroup: "P"}}
	applyQuotas(cards, Quotas{GandVT: 8, P: 0, Known: true})
	if !cards[0].FitsQuota || cards[1].FitsQuota {
		t.Fatalf("quota check wrong: %+v", cards)
	}
	applyQuotas(cards, Quotas{Known: false})
	if cards[0].FitsQuota {
		t.Fatal("unknown quota must never allow a launch")
	}
}
