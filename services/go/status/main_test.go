package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A stand-in for the website: the demo's costs need the cookie /demo gives.
func site(down map[string]bool) *httptest.Server {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		_, err := r.Cookie("demo")
		switch {
		case down[r.URL.Path]:
			w.WriteHeader(http.StatusBadGateway)
		case r.URL.Path == "/demo":
			http.SetCookie(w, &http.Cookie{Name: "demo", Value: "1", Path: "/"})
			http.Redirect(w, r, "/overview", http.StatusTemporaryRedirect)
		case r.URL.Path == "/v1/events" && r.Method != http.MethodPost, r.URL.Path == "/api/costs" && err != nil:
			w.WriteHeader(http.StatusNotFound)
		case strings.HasPrefix(r.URL.Path, "/v1/"):
			w.WriteHeader(http.StatusUnauthorized)
		}
	})
	return httptest.NewServer(mux)
}

func newBoard() *board { return &board{results: make([][]Result, len(checks))} }

func body(t *testing.T, b *board, path string) string {
	t.Helper()
	w := httptest.NewRecorder()
	b.routes("https://arthos.test").ServeHTTP(w, httptest.NewRequest("GET", path, nil))
	if w.Code != http.StatusOK {
		t.Fatalf("%s answered %d", path, w.Code)
	}
	return w.Body.String()
}

func TestEverythingWorks(t *testing.T) {
	srv := site(nil)
	defer srv.Close()
	b := newBoard()
	if got := body(t, b, "/"); !strings.Contains(got, "Checking for the first time") || strings.Contains(got, "Last checked") {
		t.Error("before the first round it should not claim anything")
	}
	b.round(context.Background(), srv.URL)
	for _, r := range b.view(time.Now()).Rows {
		if r.State != "ok" || r.Up != 100 || r.Bars[bars-1].State != "ok" || r.Bars[0].State != "none" {
			t.Errorf("%+v", r)
		}
	}
	if got := body(t, b, "/"); !strings.Contains(got, "Everything is working") {
		t.Error("headline")
	}
}

func TestOnePartFails(t *testing.T) {
	down := map[string]bool{"/v1/rules": true}
	srv := site(down)
	defer srv.Close()
	b := newBoard()
	state := func() string { b.round(context.Background(), srv.URL); return b.view(time.Now()).State }
	if s := state(); s != "down" {
		t.Errorf("failing from the start: %s", s)
	}
	delete(down, "/v1/rules")
	if s := state(); s != "ok" {
		t.Errorf("works again: %s", s)
	}
	down["/v1/rules"] = true
	if s := state(); s != "slow" {
		t.Errorf("one failure may be the network: %s", s)
	}
	if s := state(); s != "down" {
		t.Errorf("two in a row: %s", s)
	}
	if got := body(t, b, "/"); !strings.Contains(got, "Something is not working") || !strings.Contains(got, "25.0% of checks worked") {
		t.Error("the page should say so")
	}
	if got := body(t, b, "/status.json"); !strings.Contains(got, `"state":"down"`) {
		t.Error(got)
	}
}

func TestSiteGone(t *testing.T) {
	srv := site(nil)
	srv.Close()
	b := newBoard()
	b.round(context.Background(), srv.URL)
	if s := b.view(time.Now()).State; s != "down" {
		t.Error(s)
	}
}

func TestKeepsOneDay(t *testing.T) {
	b := newBoard()
	now := time.Now()
	for i := range b.results {
		for m := keep + 5; m > 0; m-- {
			b.results[i] = append(b.results[i], Result{At: now.Add(-time.Duration(m) * time.Minute), OK: true})
		}
	}
	srv := site(nil)
	defer srv.Close()
	b.round(context.Background(), srv.URL)
	if n := len(b.results[0]); n != keep {
		t.Errorf("kept %d", n)
	}
}
