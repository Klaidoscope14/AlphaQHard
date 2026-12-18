// Optimisation service: savings ideas from real usage, and GPU server cards
// (AWS prices and the account's GPU limits, read-only).
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"slices"
	"time"

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit"
)

type server struct {
	http       *http.Client
	apiKey     string
	costURL    string
	limitURL   string
	pricesFile string
	gpus       *gpuCatalog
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

// getJSON asks the cost service.
func (s *server) getJSON(ctx context.Context, path string, q url.Values, out any) error {
	return s.getFrom(ctx, s.costURL, path, q, out)
}

func (s *server) getFrom(ctx context.Context, base, path string, q url.Values, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path+"?"+q.Encode(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("x-api-key", s.apiKey)
	resp, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s returned %d", path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// pricesOf is what this customer pays: the shared prices with their own on
// top, as the limit service keeps them. If it cannot be asked: the shared ones.
func (s *server) pricesOf(ctx context.Context, tenant string) (Prices, error) {
	var got struct {
		Prices Prices `json:"prices"`
	}
	if err := s.getFrom(ctx, s.limitURL, "/v1/prices", url.Values{"tenant": {tenant}}, &got); err != nil || len(got.Prices) == 0 {
		slog.Warn("using the shared prices", "err", err)
		return s.loadPrices()
	}
	return got.Prices, nil
}

func (s *server) loadPrices() (Prices, error) {
	raw, err := os.ReadFile(s.pricesFile)
	if err != nil {
		return nil, err
	}
	var all map[string]json.RawMessage
	if err := json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	p := Prices{}
	for prov, models := range all {
		if len(prov) > 0 && prov[0] == '_' {
			continue // comments
		}
		var m map[string]Price
		if err := json.Unmarshal(models, &m); err != nil {
			return nil, err
		}
		p[prov] = m
	}
	return p, nil
}

// GET /v1/recommendations?tenant=dev — ideas from the last 24 hours of requests.
func (s *server) recommendations(w http.ResponseWriter, r *http.Request) {
	tenant := envOr(r.URL.Query().Get("tenant"), "dev")
	now := time.Now()
	q := url.Values{"tenant": {tenant}, "from_ms": {fmt.Sprint(now.Add(-24 * time.Hour).UnixMilli())}, "to_ms": {fmt.Sprint(now.UnixMilli())}}
	var body struct {
		Requests  []Request `json:"requests"`
		Truncated bool      `json:"truncated"`
	}
	if err := s.getJSON(r.Context(), "/v1/requests", q, &body); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	prices, err := s.pricesOf(r.Context(), tenant)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not read prices: " + err.Error()})
		return
	}
	recs := recommend(body.Requests, prices, 1)
	if recs == nil {
		recs = []Rec{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"tenant": tenant, "requests_analysed": len(body.Requests), "period_hours": 24,
		"sample_truncated": body.Truncated, "recommendations": recs,
	})
}

// GET /v1/models?tenant=dev — models we know the price of, and which ones each
// app used in the last day: what a cost test can choose from.
func (s *server) models(w http.ResponseWriter, r *http.Request) {
	prices, err := s.pricesOf(r.Context(), envOr(r.URL.Query().Get("tenant"), "dev"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "price list unavailable"})
		return
	}
	now := time.Now().UnixMilli()
	var data struct {
		Requests []Request `json:"requests"`
	}
	q := url.Values{"tenant": {envOr(r.URL.Query().Get("tenant"), "dev")}, "from_ms": {fmt.Sprint(now - 86_400_000)}, "to_ms": {fmt.Sprint(now)}, "limit": {"5000"}, "newest": {"true"}}
	if err := s.getJSON(r.Context(), "/v1/requests", q, &data); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "cost data unavailable"})
		return
	}
	apps := map[string][]string{}
	for _, req := range data.Requests {
		if req.TestID == nil && req.Status < 400 && !slices.Contains(apps[req.App], req.Model) {
			apps[req.App] = append(apps[req.App], req.Model)
		}
	}
	known := []string{}
	for _, models := range prices {
		for m := range models {
			known = append(known, m)
		}
	}
	slices.Sort(known)
	writeJSON(w, http.StatusOK, map[string]any{"models": known, "apps": apps})
}

// GET /v1/gpus?tenant=dev — GPU cards with prices and whether the account's limits allow them.
func (s *server) gpuCards(w http.ResponseWriter, r *http.Request) {
	tenant := envOr(r.URL.Query().Get("tenant"), "dev")
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	cards, quotas, warn := s.gpus.get(ctx)
	var forecast struct {
		Total struct {
			MonthEndUSD float64 `json:"month_end_usd"`
			DailyRate   float64 `json:"daily_rate_usd"`
		} `json:"total"`
	}
	_ = s.getJSON(ctx, "/v1/forecast", url.Values{"tenant": {tenant}}, &forecast)
	if cards == nil {
		cards = []GPUCard{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"region": s.gpus.region, "cards": cards, "quotas": quotas, "warning": warn,
		"api_month_end_usd": forecast.Total.MonthEndUSD, "api_daily_rate_usd": forecast.Total.DailyRate,
		"hours_per_month":   HoursPerMonth,
		"quota_request_url": "https://console.aws.amazon.com/servicequotas/home/services/ec2/quotas/" + quotaGandVT,
	})
}

func envOr(v, d string) string {
	if v == "" {
		return d
	}
	return v
}

func main() {
	listen := env("OPTIMISE_LISTEN", "127.0.0.1:8087")
	kit.HealthcheckIfAsked(listen)
	ctx, stop := kit.StopContext()
	defer stop()
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
	s := &server{
		http:       &http.Client{Timeout: 15 * time.Second},
		apiKey:     env("AQ_API_KEY", "dev-key"),
		costURL:    env("COST_URL", "http://127.0.0.1:8082"),
		limitURL:   env("LIMIT_URL", "http://127.0.0.1:8083"),
		pricesFile: env("PRICES_FILE", "config/prices.json"),
		gpus:       &gpuCatalog{region: env("GPU_REGION", "ap-south-1")},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("GET /v1/recommendations", s.authed(s.recommendations))
	mux.HandleFunc("GET /v1/models", s.authed(s.models))
	mux.HandleFunc("GET /v1/gpus", s.authed(s.gpuCards))
	slog.Info("optimisation service started", "listen", listen)
	if err := kit.Serve(ctx, listen, mux); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}
