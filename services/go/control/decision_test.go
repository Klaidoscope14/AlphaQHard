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
