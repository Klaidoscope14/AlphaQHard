package main

import "math"

// Decision is the question put to an owner when an app reaches its budget:
// continue (raise the limit) or stop. If nobody answers by the deadline, the
// owner's preset default applies.
//
// The control service runs this workflow, saving every step in DynamoDB.
type Decision struct {
	ID         string  `json:"decision_id"`
	Tenant     string  `json:"tenant"`
	App        string  `json:"app"`
	Status     string  `json:"status"` // waiting | applying | continued | stopped | lapsed
	CreatedMs  int64   `json:"created_ms"`
	DeadlineMs int64   `json:"deadline_ms"`
	OnTimeout  string  `json:"on_timeout"` // stop | continue
	LimitUSD   float64 `json:"limit_usd"`
	SpendUSD   float64 `json:"spend_usd"`
	ResolvedMs int64   `json:"resolved_ms,omitempty"`
	ResolvedBy string  `json:"resolved_by,omitempty"` // a user, or "timeout"
	AddedUSD   float64 `json:"added_usd,omitempty"`
	// While applying: what was chosen and when, so another copy can finish
	// the job if this one dies halfway.
	Choice    string `json:"choice,omitempty"`
	ClaimedMs int64  `json:"claimed_ms,omitempty"`
	// The roles of whoever chose, so a copy that finishes the job asks for
	// their permission and not for an admin's.
	Roles []string `json:"roles,omitempty"`
	// Start of the budget's day or month, from the limit service.
	PeriodMs int64 `json:"period_start_ms,omitempty"`
}

const (
	Waiting   = "waiting"
	Applying  = "applying"
	Continued = "continued"
	Stopped   = "stopped"
	// Lapsed: the hold ended by itself (e.g. a new day's budget began).
	Lapsed = "lapsed"

	// A choice still being applied after this long belonged to a copy that died.
	abandonedAfterMs = 30_000
	keepDays         = 90
)

// timeoutAddUSD is how much a timed-out "continue" raises the limit by:
// half the current limit, at least $0.001, rounded to 6 decimals.
func timeoutAddUSD(limitUSD float64) float64 {
	add := math.Max(limitUSD*0.5, 0.001)
	return math.Round(add*1e6) / 1e6
}

// expired reports whether a waiting decision has passed its deadline.
func expired(d Decision, nowMs int64) bool {
	return d.Status == Waiting && d.DeadlineMs > 0 && nowMs >= d.DeadlineMs
}

// defaultAction is what to do when the owner did not answer in time.
func defaultAction(d Decision) (status string, addUSD float64) {
	if d.OnTimeout == "continue" {
		return Continued, timeoutAddUSD(d.LimitUSD)
	}
	return Stopped, 0
}

// raisedAlready: did nobody answer, and the budget go up by itself, earlier in
// this period? Then it must not happen again: each time adds half, so a runaway
// app would soon have no budget at all.
func raisedAlready(all []Decision, d Decision) bool {
	for _, o := range all {
		if o.App == d.App && o.ID != d.ID && o.PeriodMs == d.PeriodMs && o.Choice == Continued && o.Status != Lapsed && o.ResolvedBy == presetDefault.user {
			return true
		}
	}
	return false
}

// abandoned reports whether whoever was applying this decision has died.
func abandoned(d Decision, nowMs int64) bool {
	return d.Status == Applying && nowMs >= d.ClaimedMs+abandonedAfterMs
}
