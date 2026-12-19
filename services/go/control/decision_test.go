package main

import "testing"

func TestTimeoutContinueAddsHalfTheLimit(t *testing.T) {
	status, add := defaultAction(Decision{OnTimeout: "continue", LimitUSD: 0.01})
	if status != Continued || add != 0.005 {
		t.Fatalf("got %s %v, want continued 0.005", status, add)
	}
}

func TestTimeoutContinueHasAFloor(t *testing.T) {
	if _, add := defaultAction(Decision{OnTimeout: "continue", LimitUSD: 0}); add != 0.001 {
		t.Fatalf("got %v, want 0.001", add)
	}
}

func TestTimeoutStopIsTheDefault(t *testing.T) {
	for _, on := range []string{"stop", "", "unknown"} {
		if status, add := defaultAction(Decision{OnTimeout: on, LimitUSD: 1}); status != Stopped || add != 0 {
			t.Fatalf("on_timeout=%q: got %s %v", on, status, add)
		}
	}
}

func TestExpired(t *testing.T) {
	d := Decision{Status: Waiting, DeadlineMs: 1000}
	if expired(d, 999) || !expired(d, 1000) {
		t.Fatal("deadline boundary wrong")
	}
	d.Status = Continued
	if expired(d, 5000) {
		t.Fatal("resolved decisions never expire")
	}
}

func TestAbandoned(t *testing.T) {
	d := Decision{Status: Applying, ClaimedMs: 1000}
	if abandoned(d, 30_999) || !abandoned(d, 31_000) {
		t.Fatal("boundary wrong")
	}
	d.Status = Continued
	if abandoned(d, 99_999) {
		t.Fatal("finished decisions are never abandoned")
	}
}

// Nobody answered: the budget may go up by itself once in a day or month.
func TestUnansweredContinueRaisesOnlyOnce(t *testing.T) {
	now := Decision{ID: "new", App: "bot", PeriodMs: 100}
	raised := Decision{ID: "old", App: "bot", PeriodMs: 100, Status: Continued, Choice: Continued, ResolvedBy: "timeout"}
	with := func(change func(*Decision)) []Decision { d := raised; change(&d); return []Decision{d} }
	if !raisedAlready([]Decision{raised}, now) {
		t.Error("it went up by itself earlier today")
	}
	for name, all := range map[string][]Decision{
		"nothing yet":    nil,
		"itself":         with(func(d *Decision) { d.ID = "new" }),
		"another app":    with(func(d *Decision) { d.App = "web" }),
		"yesterday":      with(func(d *Decision) { d.PeriodMs = 1 }),
		"the owner did":  with(func(d *Decision) { d.ResolvedBy = "asha@a.test" }),
		"stopped":        with(func(d *Decision) { d.Status, d.Choice = Stopped, Stopped }),
		"did not happen": with(func(d *Decision) { d.Status = Lapsed }),
	} {
		if raisedAlready(all, now) {
			t.Errorf("%s: should not count", name)
		}
	}
}
