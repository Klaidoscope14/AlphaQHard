// Optimisation service: savings ideas from real usage, and GPU server cards
// (AWS prices, read-only).
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit"
)

type server struct {
	http       *http.Client
	apiKey     string
	costURL    string
	limitURL   string
	pricesFile string
	// Published speed tests, for comparing self-hosting with the API.
	benchmarksFile string
	gpus           *gpuCatalog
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

// savings asks the cost service what each app's calls cost, here and on other models.
func (s *server) savings(ctx context.Context, tenant string) (days int, groups []Group, err error) {
	var body struct {
		Days   int     `json:"days"`
		Groups []Group `json:"groups"`
	}
	err = s.getJSON(ctx, "/v1/savings", url.Values{"tenant": {tenant}}, &body)
	return body.Days, body.Groups, err
}

// GET /v1/recommendations?tenant=dev — ideas from every call in the last days.
func (s *server) recommendations(w http.ResponseWriter, r *http.Request) {
	tenant := envOr(r.URL.Query().Get("tenant"), "dev")
	days, groups, err := s.savings(r.Context(), tenant)
	if err != nil {
		slog.Warn("could not read savings", "tenant", tenant, "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "the savings ideas are not available right now; try again"})
		return
	}
	recs := recommend(groups)
	if recs == nil {
		recs = []Rec{}
	}
	calls := 0.0
	for _, g := range groups {
		calls += g.Calls
	}
	writeJSON(w, http.StatusOK, map[string]any{"tenant": tenant, "requests_analysed": calls, "days": days, "recommendations": recs})
}

// priced lists the models this customer has a price for: the shared ones and
// their own, as the limit service keeps them. If it cannot be asked: the shared ones.
func (s *server) priced(ctx context.Context, tenant string) ([]string, error) {
	var got struct {
		Prices map[string]map[string]any `json:"prices"`
	}
	err := s.getFrom(ctx, s.limitURL, "/v1/prices", url.Values{"tenant": {tenant}}, &got)
	if err == nil && len(got.Prices) > 0 {
		known := []string{}
		for _, models := range got.Prices {
			known = slices.AppendSeq(known, maps.Keys(models))
		}
		slices.Sort(known)
		return known, nil
	}
	slog.Warn("using the shared prices", "err", err)
	raw, err := os.ReadFile(s.pricesFile)
	if err != nil {
		return nil, err
	}
	var all map[string]json.RawMessage
	if err := json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	known := []string{}
	for provider, models := range all {
		if strings.HasPrefix(provider, "_") {
			continue // comments
		}
		var m map[string]any
		if err := json.Unmarshal(models, &m); err != nil {
			return nil, err
		}
		known = slices.AppendSeq(known, maps.Keys(m))
	}
	slices.Sort(known)
	return known, nil
}

// GET /v1/models?tenant=dev — models we know the price of, and which ones each
// app uses: what a cost test can choose from.
func (s *server) models(w http.ResponseWriter, r *http.Request) {
	known, err := s.priced(r.Context(), envOr(r.URL.Query().Get("tenant"), "dev"))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "price list unavailable"})
		return
	}
	_, groups, err := s.savings(r.Context(), envOr(r.URL.Query().Get("tenant"), "dev"))
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "cost data unavailable"})
		return
	}
	apps := map[string][]string{}
	for _, g := range groups {
		apps[g.App] = append(apps[g.App], g.Model)
	}
	writeJSON(w, http.StatusOK, map[string]any{"models": known, "apps": apps})
}

// GET /v1/gpus?tenant=dev — GPU cards with prices, and whether a server would beat paying per call.
func (s *server) gpuCards(w http.ResponseWriter, r *http.Request) {
	tenant := envOr(r.URL.Query().Get("tenant"), "dev")
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	cards, warn := s.gpus.get(ctx)
	compared := SelfHost{Reason: "The figures needed for a comparison are not available right now."}
	if benchmarks, err := loadBenchmarks(s.benchmarksFile); err != nil {
		slog.Error("no speed tests", "err", err)
	} else if _, groups, err := s.savings(ctx, tenant); err == nil {
		compared = compareSelfHost(groups, benchmarks, cards, s.gpus.region)
	}
	if cards == nil {
		cards = []GPUCard{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"region": s.gpus.region, "cards": cards, "warning": warn,
		"self_host": compared, "hours_per_month": HoursPerMonth,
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
		http:           &http.Client{Timeout: 15 * time.Second},
		apiKey:         env("AQ_API_KEY", "dev-key"),
		costURL:        env("COST_URL", "http://127.0.0.1:8082"),
		limitURL:       env("LIMIT_URL", "http://127.0.0.1:8083"),
		pricesFile:     env("PRICES_FILE", "config/prices.json"),
		benchmarksFile: env("BENCHMARKS_FILE", "config/gpu-benchmarks.json"),
		gpus:           &gpuCatalog{region: env("GPU_REGION", "ap-south-1")},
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
