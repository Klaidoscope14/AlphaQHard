package main

// What an app runs on: a Lambda function (directly or through an alias), an ECS
// service, or a workload on Kubernetes, which we only look at. The rest of the
// Account service treats them alike.

import (
	"context"
	"errors"
	"maps"
	"strings"
	"time"
)

// Running is how an app is set up right now.
type Running struct {
	Env     map[string]string
	Version string // label of the code now running
	Busy    bool   // a deploy or change is in progress
	rev     any    // what the target needs to change exactly this, and nothing newer
}

// Release is another version an app can change to, usually an earlier one.
type Release struct {
	ID      string `json:"id"`
	Version string `json:"version"`
	When    string `json:"when"`
	Newer   bool   `json:"newer"` // than the one running (after going back once)
}

type target interface {
	Read(ctx context.Context) (Running, error)
	// Write replaces the app's settings, if nothing else changed it since Read.
	Write(ctx context.Context, was Running, env map[string]string) error
	// Others lists the versions to change to, newest first. Only ones already
	// connected to our proxy: going back must not take an app out of its budget.
	Others(ctx context.Context, was Running, proxyBase string) ([]Release, error)
	GoBack(ctx context.Context, was Running, id string) error
}

// refusal is a reason for the person asking, as opposed to a failed AWS call.
type refusal string

func (r refusal) Error() string { return string(r) }

var errGone = errors.New("this app no longer exists")

const ecsPrefix = "ecs:"

// splitECS reads "ecs:<cluster>/<service>".
func splitECS(id string) (cluster, service string, ok bool) {
	rest, isECS := strings.CutPrefix(id, ecsPrefix)
	if !isECS {
		return "", "", false
	}
	cluster, service, ok = strings.Cut(rest, "/")
	return cluster, service, ok && cluster != "" && service != ""
}

// Label is the app's name in costs, budgets and alerts.
func Label(id string) string {
	if _, service, ok := splitECS(id); ok {
		return service
	}
	// Namespaces often hold the same app twice (test, live): keep their costs apart.
	if a, ok := splitEKS(id); ok {
		return a.name + "." + a.namespace
	}
	return id
}

func kindOf(id string) string {
	if strings.HasPrefix(id, ecsPrefix) {
		return "ECS service"
	}
	if strings.HasPrefix(id, eksPrefix) {
		return "Kubernetes"
	}
	return "Lambda function"
}

// goesThroughProxy reports whether these settings send AI calls to our proxy.
func goesThroughProxy(env map[string]string, proxyBase string) bool {
	return proxyBase != "" && strings.HasPrefix(env[BaseURLVar], strings.TrimRight(proxyBase, "/")+"/")
}

// wanted is how an app's settings should be. On Kubernetes the owner sets the
// address themselves, so with it in place there is nothing left to change.
func wanted(id string, was Running, proxyBase string, connect bool) map[string]string {
	_, onKubernetes := splitEKS(id)
	switch {
	case onKubernetes && connect == goesThroughProxy(was.Env, proxyBase):
		return was.Env
	case connect:
		return ConnectEnv(was.Env, proxyBase, Label(id), was.Version)
	case onKubernetes:
		return nil // refused by Write: the line has to go first
	}
	return DisconnectEnv(was.Env)
}

// releases keeps the versions worth offering: connected, and one per label.
func releases(all []Release, envs []map[string]string, current, proxyBase string) []Release {
	out, seen := []Release{}, map[string]bool{current: true}
	for i, r := range all {
		if seen[r.Version] || !goesThroughProxy(envs[i], proxyBase) {
			continue
		}
		seen[r.Version] = true
		out = append(out, r)
	}
	return out[:min(len(out), 10)]
}

// sameSettings compares settings, ignoring ours.
func sameSettings(a, b map[string]string) bool { return maps.Equal(DisconnectEnv(a), DisconnectEnv(b)) }

// waitFor asks every `every` until ready, the time is up, or an error.
func waitFor(ctx context.Context, what string, every, most time.Duration, ready func() (bool, error)) error {
	for end := time.Now().Add(most); ; {
		if ok, err := ready(); ok || err != nil {
			return err
		}
		if time.Now().After(end) {
			return errors.New(what + " took too long; try again")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(every):
		}
	}
}
