package main

import (
	"math"
	"testing"
)

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func prices() Prices {
	cached := 0.006
	return Prices{"hive": {
		"big":   {Input: 0.30, Output: 1.20, CachedInput: &cached},
		"small": {Input: 0.15, Output: 0.50},
	}}
}

func reqs(n int, model string, in, out float64, finish string) []Request {
	var rs []Request
	for i := 0; i < n; i++ {
		f := finish
		rs = append(rs, Request{App: "shop", Model: model, InputTokens: in, OutputTokens: out,
			CostUSD: (in*0.30 + out*1.20) / 1e6, Priced: true, Status: 200, FinishReason: &f})
	}
	return rs
}

func find(recs []Rec, kind string) *Rec {
	for i := range recs {
		if recs[i].Kind == kind {
			return &recs[i]
		}
	}
	return nil
}

func TestCheaperModelSavingIsExact(t *testing.T) {
	r := find(recommend(reqs(10, "big", 100, 200, "stop"), prices(), 1), "cheaper_model")
	if r == nil {
		t.Fatal("expected a cheaper-model idea")
	}
	// per request: big = (100*0.30 + 200*1.20)/1e6 = 0.00027; small = (100*0.15 + 200*0.50)/1e6 = 0.000115
	want := 10 * (0.00027 - 0.000115) * 30
	if !near(*r.MonthlySavingUSD, want) {
		t.Fatalf("saving %v, want %v", *r.MonthlySavingUSD, want)
	}
}

func TestCutOffAnswersAreReported(t *testing.T) {
	rs := append(reqs(3, "big", 50, 120, "length"), reqs(7, "big", 50, 80, "stop")...)
	r := find(recommend(rs, prices(), 1), "cut_off_answers")
	if r == nil || r.MonthlySavingUSD != nil {
		t.Fatalf("expected a cut-off note without a made-up saving, got %+v", r)
	}
}

func TestShorterAnswersOnlyWhenOutputDominates(t *testing.T) {
	if find(recommend(reqs(5, "big", 2000, 50, "stop"), prices(), 1), "shorter_answers") != nil {
		t.Fatal("input-heavy traffic should not get a shorter-answers idea")
	}
	if find(recommend(reqs(5, "big", 50, 600, "stop"), prices(), 1), "shorter_answers") == nil {
		t.Fatal("output-heavy traffic should get one")
	}
}

func TestPromptCachingForLongUncachedPrompts(t *testing.T) {
	r := find(recommend(reqs(4, "big", 2000, 50, "stop"), prices(), 1), "prompt_caching")
	if r == nil {
		t.Fatal("expected a caching idea")
	}
	want := 0.5 * 8000 * (0.30 - 0.006) / 1e6 * 30
	if !near(*r.MonthlySavingUSD, want) {
		t.Fatalf("saving %v, want %v", *r.MonthlySavingUSD, want)
	}
}

func TestUnpricedModelGetsAPriceReminderOnly(t *testing.T) {
	rs := []Request{{App: "shop", Model: "glm", InputTokens: 10, OutputTokens: 10, Status: 200}}
	recs := recommend(rs, prices(), 1)
	if len(recs) != 1 || recs[0].Kind != "unpriced" {
		t.Fatalf("got %+v", recs)
	}
}

func TestFailedRequestsAreIgnored(t *testing.T) {
	rs := reqs(5, "big", 100, 200, "stop")
	for i := range rs {
		rs[i].Status = 429
	}
	if len(recommend(rs, prices(), 1)) != 0 {
		t.Fatal("refused requests cost nothing and should give no ideas")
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
