package main

import "math"

// Decision is the question put to an owner when an app reaches its budget:
// continue (raise the limit) or stop. If nobody answers by the deadline, the
// owner's preset default applies.
//
// In AWS this workflow becomes a Step Functions state machine (see
// infra/stepfunctions/limit-decision.asl.json); locally the control service
// runs it, saving every step in DynamoDB.
type Decision struct {
	ID         string  `json:"decision_id"`
	Tenant     string  `json:"tenant"`
	App        string  `json:"app"`
	Status     string  `json:"status"` // waiting | continued | stopped
	CreatedMs  int64   `json:"created_ms"`
	DeadlineMs int64   `json:"deadline_ms"`
	OnTimeout  string  `json:"on_timeout"` // stop | continue
	LimitUSD   float64 `json:"limit_usd"`
	SpendUSD   float64 `json:"spend_usd"`
	ResolvedMs int64   `json:"resolved_ms,omitempty"`
	ResolvedBy string  `json:"resolved_by,omitempty"` // a user, or "timeout"
	AddedUSD   float64 `json:"added_usd,omitempty"`
}

const (
	Waiting   = "waiting"
	Continued = "continued"
	Stopped   = "stopped"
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
