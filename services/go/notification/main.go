// Notification service: stores alerts from other services, serves them to the
// dashboard, and sends the important ones to Slack and email (channels.go).
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/sns"
	"github.com/google/uuid"
)

const (
	table = "alerts"
	// DynamoDB deletes alerts after this long.
	keepDays = 30
)

// Alert is one message for the owner. Extra fields (decision_id,
// suggestion, ...) are kept as sent.
type Alert struct {
	ID        string          `json:"id"`
	Tenant    string          `json:"tenant"`
	App       string          `json:"app"`
	Level     string          `json:"level"` // info | warning | critical
	Kind      string          `json:"kind"`
	Message   string          `json:"message"`
	TsMs      int64           `json:"ts_ms"`
	Dismissed bool            `json:"dismissed"`
	Extra     json.RawMessage `json:"extra,omitempty"`
}

type server struct {
	db     *dynamodb.Client
	apiKey string
	out    *outbox
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func newDB(ctx context.Context) (*dynamodb.Client, error) {
	cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion(env("AWS_REGION", "ap-south-1")))
	if err != nil {
		return nil, err
	}
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	return dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) {
		if endpoint != "" {
			o.BaseEndpoint = aws.String(endpoint)
		}
	}), nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *server) authed(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !kit.SameKey(r.Header.Get("x-api-key"), s.apiKey) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "bad api key"})
			return
		}
		h(w, r)
	}
}

func sortKey(a Alert) string { return fmt.Sprintf("%013d#%s", a.TsMs, a.ID) }

func (s *server) save(ctx context.Context, a Alert) error {
	data, err := json.Marshal(a)
	if err != nil {
		return err
	}
	_, err = s.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(table),
		Item: map[string]types.AttributeValue{
			"pk":   &types.AttributeValueMemberS{Value: a.Tenant},
			"sk":   &types.AttributeValueMemberS{Value: sortKey(a)},
			"data": &types.AttributeValueMemberS{Value: string(data)},
			"ttl":  &types.AttributeValueMemberN{Value: strconv.FormatInt(a.TsMs/1000+keepDays*86400, 10)},
		},
	})
	return err
}

// POST /internal/alerts — from the limit and control services.
func (s *server) create(w http.ResponseWriter, r *http.Request) {
	var raw map[string]json.RawMessage
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&raw); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	str := func(k string) string {
		var v string
		_ = json.Unmarshal(raw[k], &v)
		return v
	}
	a := Alert{
		ID: uuid.NewString(), Tenant: str("tenant"), App: str("app"), Level: str("level"),
		Kind: str("kind"), Message: str("message"), TsMs: time.Now().UnixMilli(),
	}
	if a.Tenant == "" || a.Message == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "tenant and message are required"})
		return
	}
	for _, k := range []string{"tenant", "app", "level", "kind", "message"} {
		delete(raw, k)
	}
	if len(raw) > 0 {
		a.Extra, _ = json.Marshal(raw)
	}
	if err := s.save(r.Context(), a); err != nil {
		slog.Error("could not store alert", "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	slog.Info("alert", "tenant", a.Tenant, "app", a.App, "level", a.Level, "kind", a.Kind, "message", a.Message)
	s.out.send(a)
	writeJSON(w, http.StatusOK, a)
}

// GET /v1/alerts?tenant=dev&limit=20 — newest first.
func (s *server) list(w http.ResponseWriter, r *http.Request) {
	tenant := env2(r.URL.Query().Get("tenant"), "dev")
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit <= 0 || limit > 100 {
		limit = 20
	}
	out, err := s.db.Query(r.Context(), &dynamodb.QueryInput{
		TableName:                 aws.String(table),
		KeyConditionExpression:    aws.String("pk = :pk"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":pk": &types.AttributeValueMemberS{Value: tenant}},
		ScanIndexForward:          aws.Bool(false),
		Limit:                     aws.Int32(int32(limit)),
	})
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	alerts := make([]Alert, 0, len(out.Items))
	for _, it := range out.Items {
		if d, ok := it["data"].(*types.AttributeValueMemberS); ok {
			var a Alert
			if json.Unmarshal([]byte(d.Value), &a) == nil {
				alerts = append(alerts, a)
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"alerts": alerts})
}

// POST /v1/alerts/dismiss {tenant, id, ts_ms} — for the whole team, so admins only.
func (s *server) dismiss(w http.ResponseWriter, r *http.Request) {
	if !isAdmin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only admins may dismiss alerts"})
		return
	}
	var req struct {
		Tenant string `json:"tenant"`
		ID     string `json:"id"`
		TsMs   int64  `json:"ts_ms"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || req.ID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "id and ts_ms are required"})
		return
	}
	key := Alert{ID: req.ID, TsMs: req.TsMs}
	out, err := s.db.GetItem(r.Context(), &dynamodb.GetItemInput{
		TableName: aws.String(table),
		Key: map[string]types.AttributeValue{
			"pk": &types.AttributeValueMemberS{Value: env2(req.Tenant, "dev")},
			"sk": &types.AttributeValueMemberS{Value: sortKey(key)},
		},
	})
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	d, ok := out.Item["data"].(*types.AttributeValueMemberS)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no such alert"})
		return
	}
	var a Alert
	if json.Unmarshal([]byte(d.Value), &a) != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "bad stored alert"})
		return
	}
	a.Dismissed = true
	if err := s.save(r.Context(), a); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func env2(v, d string) string {
	if v == "" {
		return d
	}
	return v
}

func main() {
	listen := env("NOTIFY_LISTEN", "127.0.0.1:8085")
	kit.HealthcheckIfAsked(listen)
	ctx, stop := kit.StopContext()
	defer stop()
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
	db, err := newDB(ctx)
	if err != nil {
		slog.Error("aws config", "err", err)
		os.Exit(1)
	}
	s := &server{db: db, apiKey: env("AQ_API_KEY", "dev-key")}
	s.out = &outbox{channels: s.channels, slack: slackClient(), appURL: env("APP_URL", "http://127.0.0.1:3000"), wait: time.Second}
	// Email goes through Amazon SNS, so it is off on a developer's machine.
	if prefix := os.Getenv("ALERT_TOPIC_PREFIX"); prefix != "" {
		cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion(env("AWS_REGION", "ap-south-1")))
		if err != nil {
			slog.Error("aws config", "err", err)
			os.Exit(1)
		}
		s.out.mail = snsMail{api: sns.NewFromConfig(cfg), prefix: prefix}
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("POST /internal/alerts", s.authed(s.create))
	mux.HandleFunc("GET /v1/alerts", s.authed(s.list))
	mux.HandleFunc("POST /v1/alerts/dismiss", s.authed(s.dismiss))
	mux.HandleFunc("GET /v1/channels", s.authed(s.listChannels))
	mux.HandleFunc("PUT /v1/channels", s.authed(s.putChannel))
	mux.HandleFunc("DELETE /v1/channels", s.authed(s.deleteChannel))
	mux.HandleFunc("POST /v1/channels/test", s.authed(s.testChannel))
	slog.Info("notification service started", "listen", listen)
	if err := kit.Serve(ctx, listen, mux); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
	s.out.finish(8 * time.Second) // messages on their way
}
