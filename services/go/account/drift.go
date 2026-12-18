package main

// Drift detection: customers redeploy with CDK, Terraform or SAM, which can
// silently put OPENAI_BASE_URL back. We recheck every connected app, tell the
// owner once when that happens, and offer the exact setting to add.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	lambdatypes "github.com/aws/aws-sdk-go-v2/service/lambda/types"
	"github.com/aws/smithy-go"
)

// App states.
const (
	AppOK           = "ok"
	AppNewVersion   = "new_version"  // still connected, but its code changed
	AppDisconnected = "disconnected" // its AI address no longer points at the proxy
	AppMissing      = "missing"      // the function was deleted
	AppNoAccess     = "no_access"    // our role is gone, probably with the stack
)

// App is one connected app.
type App struct {
	Function      string `json:"function"`
	Status        string `json:"status"`
	Version       string `json:"version"` // of the code now running
	AutoVersion   bool   `json:"auto_version"`
	CheckedMs     int64  `json:"checked_ms"`
	StatusSinceMs int64  `json:"status_since_ms"`
}

// CheckDrift compares an app's settings and code with what we set up.
func CheckDrift(env map[string]string, proxyBase, app, codeSha256 string) (status, version string) {
	version = CodeVersion(codeSha256)
	base := strings.TrimRight(proxyBase, "/") + "/"
	if !strings.HasPrefix(env[BaseURLVar], base) {
		return AppDisconnected, version
	}
	// Without our marker the customer sets the address, and so the version, themselves.
	if _, ours := env[ConnectedVar]; ours && env[BaseURLVar] != ProxyURLFor(proxyBase, app, version) {
		return AppNewVersion, version
	}
	return AppOK, version
}

// driftMessage is the alert for a change of state ("" = nothing worth an alert).
func driftMessage(app, from, to string) (level, msg string) {
	switch to {
	case AppDisconnected:
		return "critical", app + " was disconnected, probably by a deploy: its AI calls no longer go through your budget rules. Reconnect it on the Connect page."
	case AppMissing:
		return "info", app + " no longer exists in your AWS account."
	case AppNoAccess:
		return "critical", "We can no longer check " + app + ": our role in your AWS account is gone. If you deleted our stack, " + app + "'s AI calls are failing; remove its OPENAI_BASE_URL setting."
	case AppOK:
		if from == AppDisconnected || from == AppNoAccess {
			return "info", app + " is connected again."
		}
	}
	return "", ""
}

// --- storage: in the connections table, sk = APP#<function> ---

func appKey(tenant, fn string) map[string]ddbtypes.AttributeValue {
	return map[string]ddbtypes.AttributeValue{
		"pk": &ddbtypes.AttributeValueMemberS{Value: tenant},
		"sk": &ddbtypes.AttributeValueMemberS{Value: "APP#" + fn},
	}
}

func (s *server) apps(ctx context.Context, tenant string) ([]App, error) {
	apps := []App{}
	for p := dynamodb.NewQueryPaginator(s.db, &dynamodb.QueryInput{
		TableName: aws.String(connectionsTable), KeyConditionExpression: aws.String("pk = :pk AND begins_with(sk, :a)"),
		ExpressionAttributeValues: map[string]ddbtypes.AttributeValue{
			":pk": &ddbtypes.AttributeValueMemberS{Value: tenant}, ":a": &ddbtypes.AttributeValueMemberS{Value: "APP#"},
		},
	}); p.HasMorePages(); {
		page, err := p.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, it := range page.Items {
			var a App
			if d, ok := it["data"].(*ddbtypes.AttributeValueMemberS); ok && json.Unmarshal([]byte(d.Value), &a) == nil {
				apps = append(apps, a)
			}
		}
	}
	return apps, nil
}

// saveApp stores an app. With wasStatus set, only if its status is still that,
// so with two copies running exactly one of them sends the alert.
func (s *server) saveApp(ctx context.Context, tenant string, a App, wasStatus string) (bool, error) {
	data, _ := json.Marshal(a)
	item := appKey(tenant, a.Function)
	item["data"] = &ddbtypes.AttributeValueMemberS{Value: string(data)}
	item["status"] = &ddbtypes.AttributeValueMemberS{Value: a.Status}
	in := &dynamodb.PutItemInput{TableName: aws.String(connectionsTable), Item: item}
	if wasStatus != "" {
		in.ConditionExpression = aws.String("#s = :was")
		in.ExpressionAttributeNames = map[string]string{"#s": "status"}
		in.ExpressionAttributeValues = map[string]ddbtypes.AttributeValue{":was": &ddbtypes.AttributeValueMemberS{Value: wasStatus}}
	}
	_, err := s.db.PutItem(ctx, in)
	var lost *ddbtypes.ConditionalCheckFailedException
	if errors.As(err, &lost) {
		return false, nil
	}
	return err == nil, err
}

func (s *server) forgetApp(ctx context.Context, tenant, fn string) error {
	_, err := s.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: aws.String(connectionsTable), Key: appKey(tenant, fn)})
	return err
}

// --- checking ---

// checkApp looks at one app in the customer's account. ok is false when there
// is no clear answer yet (an update in progress, or AWS could not be asked).
func (s *server) checkApp(ctx context.Context, lc *lambda.Client, c Connection, a App) (next App, ok bool) {
	next = a
	got, err := lc.GetFunctionConfiguration(ctx, &lambda.GetFunctionConfigurationInput{FunctionName: aws.String(a.Function)})
	var gone *lambdatypes.ResourceNotFoundException
	var api smithy.APIError
	switch {
	case errors.As(err, &gone):
		next.Status = AppMissing
	case errors.As(err, &api) && strings.Contains(api.ErrorCode(), "AccessDenied"):
		next.Status = AppNoAccess
	case err != nil:
		slog.Warn("could not check app", "tenant", c.Tenant, "function", a.Function, "err", err)
		return a, false
	case got.LastUpdateStatus == lambdatypes.LastUpdateStatusInProgress:
		return a, false
	default:
		vars := map[string]string{}
		if got.Environment != nil && got.Environment.Variables != nil {
			vars = got.Environment.Variables
		}
		next.Status, next.Version = CheckDrift(vars, c.ProxyBaseURL, a.Function, aws.ToString(got.CodeSha256))
		if next.Status == AppNewVersion && a.AutoVersion {
			if err := setEnv(ctx, lc, got, ConnectEnv(vars, c.ProxyBaseURL, a.Function, next.Version)); err != nil {
				slog.Warn("could not update version label", "function", a.Function, "err", err)
			} else {
				next.Status = AppOK
			}
		}
	}
	return next, true
}

func (s *server) checkTenant(ctx context.Context, tenant string) error {
	c, _, err := s.load(ctx, tenant)
	if errors.Is(err, errNoConnection) || (err == nil && c.Status != "connected") {
		return nil
	} else if err != nil {
		return err
	}
	apps, err := s.apps(ctx, tenant)
	if err != nil || len(apps) == 0 {
		return err
	}
	lc := lambda.NewFromConfig(s.customerConfig(c))
	for _, a := range apps {
		next, ok := s.checkApp(ctx, lc, c, a)
		if !ok {
			continue
		}
		now := time.Now().UnixMilli()
		next.CheckedMs = now
		if next.Status != a.Status {
			next.StatusSinceMs = now
		}
		saved, err := s.saveApp(ctx, tenant, next, a.Status)
		if err != nil {
			return err
		}
		if saved && next.Status != a.Status {
			slog.Info("app state changed", "tenant", tenant, "function", a.Function, "from", a.Status, "to", next.Status)
			if level, msg := driftMessage(a.Function, a.Status, next.Status); msg != "" {
				s.alert(ctx, tenant, a.Function, level, "drift", msg)
			}
		}
	}
	return nil
}

func (s *server) watchDrift(ctx context.Context, tenants []string, every time.Duration) {
	for {
		for _, t := range tenants {
			if err := s.checkTenant(ctx, t); err != nil {
				slog.Warn("drift check failed", "tenant", t, "err", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}

func (s *server) alert(ctx context.Context, tenant, app, level, kind, message string) {
	b, _ := json.Marshal(map[string]string{"tenant": tenant, "app": app, "level": level, "kind": kind, "message": message})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.notifyURL+"/internal/alerts", bytes.NewReader(b))
	if err == nil {
		req.Header.Set("x-api-key", s.apiKey)
		req.Header.Set("Content-Type", "application/json")
		var resp *http.Response
		if resp, err = s.http.Do(req); err == nil {
			resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				err = fmt.Errorf("status %d", resp.StatusCode)
			}
		}
	}
	if err != nil {
		slog.Warn("could not send alert", "err", err)
	}
}

// --- handlers ---

// GET /v1/connect/apps?tenant=dev[&check=1] — connected apps. Each carries the
// setting the customer should add to their own infrastructure code. That value
// contains the proxy's secret, so the dashboard shows it to admins only.
func (s *server) listApps(w http.ResponseWriter, r *http.Request) {
	ctx, tenant := r.Context(), envOr(r.URL.Query().Get("tenant"), "dev")
	if r.URL.Query().Get("check") == "1" {
		if err := s.checkTenant(ctx, tenant); err != nil {
			slog.Warn("drift check failed", "tenant", tenant, "err", err)
		}
	}
	c, _, err := s.load(ctx, tenant)
	if errors.Is(err, errNoConnection) {
		writeJSON(w, http.StatusOK, map[string]any{"apps": []App{}})
		return
	}
	apps, err2 := s.apps(ctx, tenant)
	if err != nil || err2 != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	type view struct {
		App
		Setting string `json:"setting"`
		Value   string `json:"value"`
	}
	out := make([]view, 0, len(apps))
	for _, a := range apps {
		out = append(out, view{a, BaseURLVar, ProxyURLFor(c.ProxyBaseURL, a.Function, a.Version)})
	}
	writeJSON(w, http.StatusOK, map[string]any{"apps": out})
}

// PUT /v1/connect/apps {tenant, function, auto_version}
func (s *server) setAutoVersion(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tenant      string `json:"tenant"`
		Function    string `json:"function"`
		AutoVersion bool   `json:"auto_version"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || req.Function == "" {
		fail(w, http.StatusBadRequest, "function is required")
		return
	}
	tenant := envOr(req.Tenant, "dev")
	apps, err := s.apps(r.Context(), tenant)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	for _, a := range apps {
		if a.Function != req.Function {
			continue
		}
		a.AutoVersion = req.AutoVersion
		if saved, err := s.saveApp(r.Context(), tenant, a, a.Status); err != nil || !saved {
			fail(w, http.StatusConflict, "this app is being checked right now; try again")
			return
		}
		writeJSON(w, http.StatusOK, a)
		return
	}
	fail(w, http.StatusNotFound, "that app is not connected")
}
