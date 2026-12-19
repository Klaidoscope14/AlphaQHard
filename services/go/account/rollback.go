package main

// Going back to an earlier version of an app's code: moving a Lambda alias, or
// an ECS service, to a version that is already there. Nothing is built or
// copied. An admin has to ask for it; we never do it by ourselves.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/google/uuid"
)

const changesTable = "changes"

// appFor finds a connected app by its id or its name in costs.
func (s *server) appFor(ctx context.Context, tenant, name string) (App, bool, error) {
	apps, err := s.apps(ctx, tenant)
	if err != nil {
		return App{}, false, err
	}
	i := slices.IndexFunc(apps, func(a App) bool { return a.Function == name || Label(a.Function) == name })
	if i < 0 {
		return App{}, false, nil
	}
	return apps[i], true, nil
}

// choices reads an app and the versions it can change to.
func choices(ctx context.Context, t target, proxyBase string) (Running, []Release, error) {
	now, err := t.Read(ctx)
	if err != nil {
		return now, nil, err
	}
	if now.Busy {
		return now, nil, refusal("a deploy is in progress; try again when it is done")
	}
	others, err := t.Others(ctx, now, proxyBase)
	return now, others, err
}

func explain(err error) (int, string) {
	var why refusal
	switch {
	case errors.As(err, &why):
		return http.StatusConflict, why.Error()
	case errors.Is(err, errGone):
		return http.StatusConflict, err.Error()
	}
	slog.Warn("call to the customer's account failed", "err", err)
	return http.StatusBadGateway, "AWS refused or did not answer. If you created our stack a while ago, update it to add the new permissions."
}

// GET /v1/rollback?tenant=dev&app=shop
func (s *server) rollbackChoices(w http.ResponseWriter, r *http.Request) {
	ctx, tenant, name := r.Context(), envOr(r.URL.Query().Get("tenant"), "dev"), r.URL.Query().Get("app")
	none := func(why string) {
		writeJSON(w, http.StatusOK, map[string]any{"app": name, "releases": []Release{}, "why_none": why})
	}
	c, _, err := s.load(ctx, tenant)
	app, found, err2 := s.appFor(ctx, tenant, name)
	if (err != nil && !errors.Is(err, errNoConnection)) || err2 != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	if !found || c.Status != "connected" {
		none("This app was not connected through the Connect page, so we cannot change it. Roll back with your own deploy tool.")
		return
	}
	now, others, err := choices(ctx, targetIn(s.customerConfig(c), c, app.Function), c.ProxyBaseURL)
	if err != nil {
		_, why := explain(err)
		none(why)
		return
	}
	if len(others) == 0 {
		none("There is no other version that was connected to us. Going back to an older one would take the app out of its budget rules.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"app": name, "kind": kindOf(app.Function), "current": now.Version, "releases": others})
}

// may asks the limit service's Cedar rules whether the person asking may do
// this, and the team list whether they are an admin still: a sign-in keeps the
// role it began with for 8 hours, also after someone was removed.
func (s *server) may(r *http.Request, tenant, action, app string) (bool, error) {
	if still, err := s.stillAdmin(r.Context(), tenant, r.Header.Get("x-aq-user")); err != nil || !still {
		return false, err
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, s.limitURL+"/internal/may/"+action+"?app="+url.QueryEscape(app), nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("x-api-key", s.apiKey)
	for _, h := range []string{"x-aq-user", "x-aq-roles"} {
		req.Header.Set(h, r.Header.Get(h))
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	var got struct {
		Allowed bool `json:"allowed"`
	}
	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("limit service: status %d", resp.StatusCode)
	}
	err = json.NewDecoder(resp.Body).Decode(&got)
	return got.Allowed, err
}

// POST /v1/rollback {tenant, app, id}
func (s *server) rollback(w http.ResponseWriter, r *http.Request) {
	var req struct{ Tenant, App, ID string }
	if json.NewDecoder(r.Body).Decode(&req) != nil || req.App == "" || req.ID == "" {
		fail(w, http.StatusBadRequest, "app and id are required")
		return
	}
	ctx, tenant := r.Context(), envOr(req.Tenant, "dev")
	allowed, err := s.may(r, tenant, "roll_back", req.App)
	if err != nil {
		slog.Warn("could not check permission", "err", err)
		fail(w, http.StatusServiceUnavailable, "could not check your permission; try again")
		return
	}
	if !allowed {
		fail(w, http.StatusForbidden, "only admins may roll back")
		return
	}
	c, ok := s.connected(w, ctx, tenant)
	if !ok {
		return
	}
	app, found, err := s.appFor(ctx, tenant, req.App)
	if err != nil || !found {
		fail(w, http.StatusConflict, "that app is not connected")
		return
	}
	t := targetIn(s.customerConfig(c), c, app.Function)
	was, others, err := choices(ctx, t, c.ProxyBaseURL)
	if err != nil {
		status, why := explain(err)
		fail(w, status, why)
		return
	}
	// Only a version from the list: never any id the caller makes up.
	i := slices.IndexFunc(others, func(o Release) bool { return o.ID == req.ID })
	if i < 0 {
		fail(w, http.StatusConflict, "that version is no longer available; look at the list again")
		return
	}
	if err := t.GoBack(ctx, was, req.ID); err != nil {
		status, why := explain(err)
		fail(w, status, why)
		return
	}
	user, to := r.Header.Get("x-aq-user"), others[i].Version
	summary := fmt.Sprintf("%s: changed from version %s to %s", Label(app.Function), was.Version, to)
	slog.Info("rolled back", "tenant", tenant, "app", app.Function, "from", was.Version, "to", to, "user", user)
	s.writeDown(ctx, tenant, user, Label(app.Function), summary)
	s.alert(ctx, tenant, Label(app.Function), "info", "rollback", summary+" by "+user+". The next deploy replaces it again, so fix the cause before then.")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "from": was.Version, "to": to})
}

// writeDown adds a line to the change history (read by the limit service).
func (s *server) writeDown(ctx context.Context, tenant, user, app, summary string) {
	now := time.Now()
	data, _ := json.Marshal(map[string]any{"ts_ms": now.UnixMilli(), "user": user, "app": app, "summary": summary})
	_, err := s.db.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(changesTable), Item: map[string]ddbtypes.AttributeValue{
		"pk":   &ddbtypes.AttributeValueMemberS{Value: tenant},
		"sk":   &ddbtypes.AttributeValueMemberS{Value: fmt.Sprintf("%013d#%s", now.UnixMilli(), uuid.NewString())},
		"data": &ddbtypes.AttributeValueMemberS{Value: string(data)},
		"ttl":  &ddbtypes.AttributeValueMemberN{Value: fmt.Sprint(now.AddDate(1, 0, 0).Unix())},
	}})
	if err != nil {
		slog.Warn("could not write history", "err", err)
	}
}
