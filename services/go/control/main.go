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

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit"
	"github.com/Klaidoscope14/AlphaQHard/services/go/kit/tenants"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const table = "decisions"

// actor is who asks for a change. The dashboard checks their sign-in and sends
// their name and roles; Cedar (in the limit service) decides what they may do.
type actor struct {
	user  string
	roles []string
}

// The owner's own preset answer, applied when nobody decided in time.
var presetDefault = actor{user: "timeout", roles: []string{"admin"}}

func actorOf(r *http.Request) actor {
	a := actor{user: r.Header.Get("x-aq-user")}
	for _, role := range strings.Split(r.Header.Get("x-aq-roles"), ",") {
		if role = strings.TrimSpace(role); role != "" {
			a.roles = append(a.roles, role)
		}
	}
	return a
}

type server struct {
	db        *dynamodb.Client
	http      *http.Client
	apiKey    string
	limitURL  string
	notifyURL string
	tenants   *tenants.List
	// Used by the runTimeouts loop only.
	customerIDs []string
	customersAt time.Time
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
		if !kit.SameKey(r.Header.Get("x-api-key"), s.apiKey) {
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
// It returns false if the change answered a decision that is no longer open.
func (s *server) manage(ctx context.Context, who actor, body map[string]any) (bool, error) {
	body["user"] = who.user
	body["roles"] = append([]string{}, who.roles...)
	status, text, err := s.post(ctx, s.limitURL+"/internal/manage", body)
	switch {
	case err != nil:
		slog.Warn("limit service unreachable", "err", err) // holds an internal address
		return false, errors.New("the budget service did not answer; try again")
	case status == http.StatusForbidden:
		var e struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal([]byte(text), &e)
		return false, fmt.Errorf("%w: %s", errNotAllowed, e.Error)
	case status >= 500:
		slog.Warn("limit service failed", "status", status, "answer", text)
		return false, errors.New("the budget service could not do that right now; try again")
	case status != http.StatusOK:
		return false, fmt.Errorf("limit service refused (%d): %s", status, strings.TrimSpace(text))
	}
	out := struct {
		Applied bool `json:"applied"`
	}{Applied: true}
	_ = json.Unmarshal([]byte(text), &out)
	return out.Applied, nil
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

func item(d Decision) map[string]types.AttributeValue {
	data, _ := json.Marshal(d)
	it := key(d.Tenant, d.ID)
	it["status"] = &types.AttributeValueMemberS{Value: d.Status}
	it["claimed_ms"] = &types.AttributeValueMemberN{Value: strconv.FormatInt(d.ClaimedMs, 10)}
	it["data"] = &types.AttributeValueMemberS{Value: string(data)}
	if d.Status != Waiting && d.Status != Applying {
		// DynamoDB deletes finished decisions after this.
		it["ttl"] = &types.AttributeValueMemberN{Value: strconv.FormatInt(d.CreatedMs/1000+keepDays*86400, 10)}
	}
	return it
}

func (s *server) put(ctx context.Context, d Decision, onlyIfNew bool) error {
	in := &dynamodb.PutItemInput{TableName: aws.String(table), Item: item(d)}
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

	errNotAllowed = errors.New("not allowed")
)

// claim marks a decision as being applied, with the choice. It succeeds only if
// the decision is still waiting, or the copy that was applying it has died, so
// the owner and the timeout can never both act.
func (s *server) claim(ctx context.Context, d Decision) error {
	_, err := s.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName:                aws.String(table),
		Item:                     item(d),
		ConditionExpression:      aws.String("#s = :waiting OR (#s = :applying AND claimed_ms <= :dead)"),
		ExpressionAttributeNames: map[string]string{"#s": "status"},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":waiting":  &types.AttributeValueMemberS{Value: Waiting},
			":applying": &types.AttributeValueMemberS{Value: Applying},
			":dead":     &types.AttributeValueMemberN{Value: strconv.FormatInt(d.ClaimedMs-abandonedAfterMs, 10)},
		},
	})
	var cond *types.ConditionalCheckFailedException
	if errors.As(err, &cond) {
		return errDecided
	}
	return err
}

func (s *server) list(ctx context.Context, tenant string) ([]Decision, error) {
	ds := []Decision{}
	for p := dynamodb.NewQueryPaginator(s.db, &dynamodb.QueryInput{
		TableName:                 aws.String(table),
		KeyConditionExpression:    aws.String("pk = :pk AND begins_with(sk, :p)"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":pk": &types.AttributeValueMemberS{Value: tenant}, ":p": &types.AttributeValueMemberS{Value: "DEC#"}},
	}); p.HasMorePages(); {
		out, err := p.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, it := range out.Items {
			if data, ok := it["data"].(*types.AttributeValueMemberS); ok {
				var d Decision
				if json.Unmarshal([]byte(data.Value), &d) == nil {
					ds = append(ds, d)
				}
			}
		}
	}
	return ds, nil
}

// resolve records a choice (Continued or Stopped) and carries it out.
func (s *server) resolve(ctx context.Context, who actor, tenant, id, choice string, addUSD float64) (Decision, error) {
	d, err := s.get(ctx, tenant, id)
	if err != nil {
		return d, err
	}
	if d.Status != Waiting {
		return d, errDecided
	}
	d.Choice, d.AddedUSD, d.ResolvedBy, d.Roles = choice, addUSD, who.user, who.roles
	return s.apply(ctx, who, d)
}

// apply carries out d.Choice. Safe to run again after a crash: the limit
// service acts on each decision at most once.
func (s *server) apply(ctx context.Context, who actor, d Decision) (Decision, error) {
	d.Status, d.ClaimedMs = Applying, time.Now().UnixMilli()
	if err := s.claim(ctx, d); err != nil {
		return d, err
	}
	// From here the work must finish even if the browser goes away.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
	defer cancel()
	body := map[string]any{"tenant": d.Tenant, "app": d.App, "action": "stop", "decision_id": d.ID}
	if d.Choice == Continued {
		body["action"], body["add_usd"] = "raise_limit", d.AddedUSD
	}
	applied, err := s.manage(ctx, who, body)
	if err != nil {
		// Put it back so the owner (or the timeout) can try again.
		d.Status, d.Choice, d.AddedUSD, d.ResolvedBy, d.Roles, d.ClaimedMs = Waiting, "", 0, "", nil, 0
		if e := s.put(ctx, d, false); e != nil {
			slog.Warn("could not reopen decision; it is retried later", "id", d.ID, "err", e)
		}
		return d, err
	}
	d.Status, d.ResolvedMs = d.Choice, time.Now().UnixMilli()
	if !applied {
		d.Status, d.AddedUSD = Lapsed, 0
	}
	if err := s.put(ctx, d, false); err != nil {
		slog.Warn("decision applied but not saved; it is retried later", "id", d.ID, "err", err)
	}
	switch d.Status {
	case Continued:
		s.alert(ctx, d.Tenant, d.App, "info", "decision", fmt.Sprintf("%s: limit raised by $%.6f (%s).", d.App, d.AddedUSD, d.ResolvedBy))
	case Stopped:
		s.alert(ctx, d.Tenant, d.App, "info", "decision", fmt.Sprintf("%s: AI calls stopped (%s).", d.App, d.ResolvedBy))
	}
	slog.Info("decision resolved", "tenant", d.Tenant, "app", d.App, "status", d.Status, "by", d.ResolvedBy, "add_usd", d.AddedUSD)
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
	if d.OnTimeout == "continue" {
		// Decided now, so the owner is told what will really happen.
		all, err := s.list(r.Context(), d.Tenant)
		if err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
			return
		}
		if raisedAlready(all, d) {
			d.OnTimeout = "stop"
		}
	}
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
	d, err := s.resolve(r.Context(), actorOf(r), envOr(req.Tenant, "dev"), req.DecisionID, status, req.AddUSD)
	switch {
	case errors.Is(err, errNotFound):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case errors.Is(err, errDecided):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "decision": d})
	case errors.Is(err, errNotAllowed):
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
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
	delete(req, "decision_id") // only /v1/decisions/resolve answers decisions
	if _, err := s.manage(r.Context(), actorOf(r), req); err != nil {
		status := http.StatusBadGateway
		if errors.Is(err, errNotAllowed) {
			status = http.StatusForbidden
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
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

// customers is the customer list, reread every 15 seconds.
func (s *server) customers(ctx context.Context) []string {
	if time.Since(s.customersAt) > 15*time.Second {
		s.customerIDs, s.customersAt = s.tenants.Get(ctx), time.Now()
	}
	return s.customerIDs
}

// runTimeouts applies each owner's default when a decision passes its deadline.
func (s *server) runTimeouts(ctx context.Context, every time.Duration) {
	for {
		now := time.Now().UnixMilli()
		for _, t := range s.customers(ctx) {
			ds, err := s.list(ctx, t)
			if err != nil {
				slog.Warn("could not check deadlines", "err", err)
				continue
			}
			for _, d := range ds {
				var err error
				switch {
				case expired(d, now):
					choice, add := defaultAction(d)
					_, err = s.resolve(ctx, presetDefault, t, d.ID, choice, add)
				case abandoned(d, now):
					// Asked again with their own roles: the copy that died may not
					// have got as far as checking them.
					_, err = s.apply(ctx, actor{user: d.ResolvedBy, roles: d.Roles}, d)
				}
				if err != nil && !errors.Is(err, errDecided) {
					slog.Warn("could not finish decision", "id", d.ID, "err", err)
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
	listen := env("CONTROL_LISTEN", "127.0.0.1:8084")
	kit.HealthcheckIfAsked(listen)
	ctx, stop := kit.StopContext()
	defer stop()
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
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
		tenants:   tenants.New(db, env("TENANTS", "dev")),
	}
	go s.runTimeouts(ctx, 2*time.Second)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("POST /internal/decisions", s.authed(s.createDecision))
	mux.HandleFunc("GET /v1/decisions", s.authed(s.listDecisions))
	mux.HandleFunc("POST /v1/decisions/resolve", s.authed(s.resolveDecision))
	mux.HandleFunc("POST /v1/manage", s.authed(s.manageApp))
	slog.Info("control service started", "listen", listen)
	if err := kit.Serve(ctx, listen, mux); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}
