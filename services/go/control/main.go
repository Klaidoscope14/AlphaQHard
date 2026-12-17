// Control service: carries out the owner's choices (switch model, continue,
// stop, resume) by asking the limit service, which checks them against the
// Cedar policies. It also runs the "wait for the owner, else apply the
// default" workflow for apps that reached their budget.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const table = "decisions"

// Until dashboard sign-in exists, owner actions come from this admin user.
var (
	dashboardUser  = "dashboard"
	dashboardRoles = []string{"admin"}
)

type server struct {
	db        *dynamodb.Client
	http      *http.Client
	apiKey    string
	limitURL  string
	notifyURL string
	tenants   []string
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *server) authed(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-api-key") != s.apiKey {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "bad api key"})
			return
		}
		h(w, r)
	}
}

// --- calls to other services ---

func (s *server) post(ctx context.Context, url string, body any) (int, string, error) {
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	if err != nil {
		return 0, "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", s.apiKey)
	resp, err := s.http.Do(req)
	if err != nil {
		return 0, "", err
	}
	defer resp.Body.Close()
	text, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return resp.StatusCode, string(text), nil
}

// manage asks the limit service to apply a change (it checks Cedar first).
func (s *server) manage(ctx context.Context, body map[string]any) error {
	body["user"] = dashboardUser
	body["roles"] = dashboardRoles
	status, text, err := s.post(ctx, s.limitURL+"/internal/manage", body)
	if err != nil {
		return fmt.Errorf("limit service unreachable: %w", err)
	}
	if status != http.StatusOK {
		return fmt.Errorf("limit service refused (%d): %s", status, strings.TrimSpace(text))
	}
	return nil
}

func (s *server) alert(ctx context.Context, tenant, app, level, kind, message string) {
	body := map[string]any{"tenant": tenant, "app": app, "level": level, "kind": kind, "message": message}
	if status, _, err := s.post(ctx, s.notifyURL+"/internal/alerts", body); err != nil || status != http.StatusOK {
		slog.Warn("could not send alert", "err", err, "status", status)
	}
}

// --- decisions table ---

func key(tenant, id string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"pk": &types.AttributeValueMemberS{Value: tenant},
		"sk": &types.AttributeValueMemberS{Value: "DEC#" + id},
	}
}

func (s *server) put(ctx context.Context, d Decision, onlyIfNew bool) error {
	data, _ := json.Marshal(d)
	in := &dynamodb.PutItemInput{
		TableName: aws.String(table),
		Item: map[string]types.AttributeValue{
			"pk":          &types.AttributeValueMemberS{Value: d.Tenant},
			"sk":          &types.AttributeValueMemberS{Value: "DEC#" + d.ID},
			"status":      &types.AttributeValueMemberS{Value: d.Status},
			"deadline_ms": &types.AttributeValueMemberN{Value: strconv.FormatInt(d.DeadlineMs, 10)},
			"data":        &types.AttributeValueMemberS{Value: string(data)},
		},
	}
	if onlyIfNew {
		in.ConditionExpression = aws.String("attribute_not_exists(pk)")
	}
	_, err := s.db.PutItem(ctx, in)
	return err
}

func (s *server) get(ctx context.Context, tenant, id string) (Decision, error) {
	var d Decision
	out, err := s.db.GetItem(ctx, &dynamodb.GetItemInput{TableName: aws.String(table), Key: key(tenant, id)})
	if err != nil {
		return d, err
	}
	data, ok := out.Item["data"].(*types.AttributeValueMemberS)
	if !ok {
		return d, errNotFound
	}
	return d, json.Unmarshal([]byte(data.Value), &d)
}

var (
	errNotFound = errors.New("no such decision")
	errDecided  = errors.New("decision already made")
)

// claim moves a decision from waiting to the given status, only if it is
// still waiting, so the owner and the timeout can never both act.
func (s *server) claim(ctx context.Context, tenant, id, to string) error {
	_, err := s.db.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName:                 aws.String(table),
		Key:                       key(tenant, id),
		UpdateExpression:          aws.String("SET #s = :to"),
		ConditionExpression:       aws.String("#s = :waiting"),
		ExpressionAttributeNames:  map[string]string{"#s": "status"},
		ExpressionAttributeValues: map[string]types.AttributeValue{":to": &types.AttributeValueMemberS{Value: to}, ":waiting": &types.AttributeValueMemberS{Value: Waiting}},
	})
	var cond *types.ConditionalCheckFailedException
	if errors.As(err, &cond) {
		return errDecided
	}
	return err
}

func (s *server) list(ctx context.Context, tenant string) ([]Decision, error) {
	out, err := s.db.Query(ctx, &dynamodb.QueryInput{
		TableName:                 aws.String(table),
		KeyConditionExpression:    aws.String("pk = :pk AND begins_with(sk, :p)"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":pk": &types.AttributeValueMemberS{Value: tenant}, ":p": &types.AttributeValueMemberS{Value: "DEC#"}},
	})
	if err != nil {
		return nil, err
	}
	ds := make([]Decision, 0, len(out.Items))
	for _, it := range out.Items {
		if data, ok := it["data"].(*types.AttributeValueMemberS); ok {
			var d Decision
			if json.Unmarshal([]byte(data.Value), &d) == nil {
				ds = append(ds, d)
			}
		}
	}
	return ds, nil
}

// resolve carries out a decision: continue (raise the limit by addUSD) or stop.
func (s *server) resolve(ctx context.Context, tenant, id, status string, addUSD float64, by string) (Decision, error) {
	d, err := s.get(ctx, tenant, id)
	if err != nil {
		return d, err
	}
	if d.Status != Waiting {
		return d, errDecided
	}
	if err := s.claim(ctx, tenant, id, status); err != nil {
		return d, err
	}
	body := map[string]any{"tenant": tenant, "app": d.App, "action": "stop"}
	if status == Continued {
		body = map[string]any{"tenant": tenant, "app": d.App, "action": "raise_limit", "add_usd": addUSD}
	}
	if err := s.manage(ctx, body); err != nil {
		// Put it back so the owner (or the timeout) can try again.
		d.Status = Waiting
		_ = s.put(ctx, d, false)
		return d, err
	}
	d.Status, d.ResolvedMs, d.ResolvedBy, d.AddedUSD = status, time.Now().UnixMilli(), by, addUSD
	if err := s.put(ctx, d, false); err != nil {
		slog.Warn("decision applied but not saved", "id", id, "err", err)
	}
	msg := fmt.Sprintf("%s: AI calls stopped (%s).", d.App, by)
	if status == Continued {
		msg = fmt.Sprintf("%s: limit raised by $%.6f, held calls released (%s).", d.App, addUSD, by)
	}
	s.alert(ctx, tenant, d.App, "info", "decision", msg)
	slog.Info("decision resolved", "tenant", tenant, "app", d.App, "status", status, "by", by, "add_usd", addUSD)
	return d, nil
}

// --- HTTP handlers ---

// POST /internal/decisions — the limit service reports a new hold.
func (s *server) createDecision(w http.ResponseWriter, r *http.Request) {
	var d Decision
	if err := json.NewDecoder(r.Body).Decode(&d); err != nil || d.ID == "" || d.Tenant == "" || d.App == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "decision_id, tenant and app are required"})
		return
	}
	d.Status, d.CreatedMs = Waiting, time.Now().UnixMilli()
	err := s.put(r.Context(), d, true)
	var cond *types.ConditionalCheckFailedException
	if err != nil && !errors.As(err, &cond) { // already known is fine
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, d)
}

// GET /v1/decisions?tenant=dev
func (s *server) listDecisions(w http.ResponseWriter, r *http.Request) {
	ds, err := s.list(r.Context(), envOr(r.URL.Query().Get("tenant"), "dev"))
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"decisions": ds})
}

// POST /v1/decisions/resolve {tenant, decision_id, action: continue|stop, add_usd}
func (s *server) resolveDecision(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tenant     string  `json:"tenant"`
		DecisionID string  `json:"decision_id"`
		Action     string  `json:"action"`
		AddUSD     float64 `json:"add_usd"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || req.DecisionID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "decision_id is required"})
		return
	}
	status := map[string]string{"continue": Continued, "stop": Stopped}[req.Action]
	if status == "" || (status == Continued && !(req.AddUSD > 0 && req.AddUSD <= 1e6)) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "action must be continue (with add_usd > 0) or stop"})
		return
	}
	d, err := s.resolve(r.Context(), envOr(req.Tenant, "dev"), req.DecisionID, status, req.AddUSD, dashboardUser)
	switch {
	case errors.Is(err, errNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case errors.Is(err, errDecided):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "decision": d})
	case err != nil:
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusOK, d)
	}
}

// POST /v1/manage {tenant, app, action: switch_model|stop|resume|raise_limit, from, to, add_usd}
// Owner actions outside a decision, e.g. the "switch to a cheaper model?" button.
func (s *server) manageApp(w http.ResponseWriter, r *http.Request) {
	var req map[string]any
	if json.NewDecoder(r.Body).Decode(&req) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	tenant, _ := req["tenant"].(string)
	app, _ := req["app"].(string)
	action, _ := req["action"].(string)
	if app == "" || action == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "app and action are required"})
		return
	}
	req["tenant"] = envOr(tenant, "dev")
	if err := s.manage(r.Context(), req); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if action == "switch_model" {
		from, _ := req["from"].(string)
		if to, ok := req["to"].(string); ok && to != "" {
			s.alert(r.Context(), req["tenant"].(string), app, "info", "model_switched", fmt.Sprintf("%s now uses %s instead of %s.", app, to, from))
		} else {
			s.alert(r.Context(), req["tenant"].(string), app, "info", "model_switched", fmt.Sprintf("%s is back on %s.", app, from))
		}
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func envOr(v, d string) string {
	if v == "" {
		return d
	}
	return v
}

// runTimeouts applies each owner's default when a decision passes its deadline.
func (s *server) runTimeouts(ctx context.Context, every time.Duration) {
	for {
		now := time.Now().UnixMilli()
		for _, t := range s.tenants {
			ds, err := s.list(ctx, t)
			if err != nil {
				slog.Warn("could not check deadlines", "err", err)
				continue
			}
			for _, d := range ds {
				if !expired(d, now) {
					continue
				}
				status, add := defaultAction(d)
				if _, err := s.resolve(ctx, t, d.ID, status, add, "timeout"); err != nil && !errors.Is(err, errDecided) {
					slog.Warn("could not apply default", "id", d.ID, "err", err)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
	ctx := context.Background()
	cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion(env("AWS_REGION", "ap-south-1")))
	if err != nil {
		slog.Error("aws config", "err", err)
		os.Exit(1)
	}
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	db := dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) {
		if endpoint != "" {
			o.BaseEndpoint = aws.String(endpoint)
		}
	})
	s := &server{
		db:        db,
		http:      &http.Client{Timeout: 10 * time.Second},
		apiKey:    env("AQ_API_KEY", "dev-key"),
		limitURL:  env("LIMIT_URL", "http://127.0.0.1:8083"),
		notifyURL: env("NOTIFY_URL", "http://127.0.0.1:8085"),
		tenants:   strings.Split(env("TENANTS", "dev"), ","),
	}
	go s.runTimeouts(ctx, 2*time.Second)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("POST /internal/decisions", s.authed(s.createDecision))
	mux.HandleFunc("GET /v1/decisions", s.authed(s.listDecisions))
	mux.HandleFunc("POST /v1/decisions/resolve", s.authed(s.resolveDecision))
	mux.HandleFunc("POST /v1/manage", s.authed(s.manageApp))
	listen := env("CONTROL_LISTEN", "127.0.0.1:8084")
	slog.Info("control service started", "listen", listen)
	if err := http.ListenAndServe(listen, mux); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}
