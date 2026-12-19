// Command status is the public page that says whether Arthos is working. It
// runs on Amazon Lightsail in another region, apart from everything it
// watches, so it can still answer when the platform cannot.
//
// It knows nothing secret: every check is a request any visitor could make.
// The history lives in memory, so it starts again when the page is updated.
package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"html/template"
	"io"
	"log"
	"net/http"
	"net/http/cookiejar"
	"os"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/acme/autocert"
)

const (
	every = time.Minute
	slow  = 4 * time.Second
	keep  = 24 * 60 // one day of checks
	bars  = 48      // shown per check, half an hour each
	limit = 10 * time.Second
)

// Check is one thing people rely on.
type Check struct {
	Name, What string
	Method     string
	Path, Body string
	// Want is the answer that shows it works. For the two addresses customers'
	// gateways use that is 401: the service is up, and refuses us without a key.
	Want int
	// First is opened before Path, to get the demo's cookie.
	First string
}

var checks = []Check{
	{Name: "Website", What: "The public pages", Path: "/", Want: 200},
	{Name: "Sign-in", What: "The sign-in page", Path: "/signin", Want: 200},
	{Name: "Dashboard", What: "Costs load, checked with the live demo", First: "/demo", Path: "/api/costs", Want: 200},
	{Name: "Budget rules", What: "Gateways can ask for their rules", Path: "/v1/rules?tenant=status", Want: 401},
	{Name: "Cost counting", What: "Gateways can report what calls cost", Method: "POST", Path: "/v1/events", Body: `{"events":[]}`, Want: 401},
}

// Result is how one check went.
type Result struct {
	At   time.Time
	OK   bool
	Took time.Duration
}

func (c Check) run(ctx context.Context, base string) Result {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	jar, _ := cookiejar.New(nil)
	client := &http.Client{Jar: jar}
	start := time.Now()
	code := 0
	for _, step := range []struct{ method, path, body string }{{"GET", c.First, ""}, {c.Method, c.Path, c.Body}} {
		if step.path == "" {
			continue
		}
		start = time.Now()
		req, err := http.NewRequestWithContext(ctx, step.method, base+step.path, strings.NewReader(step.body))
		if err != nil {
			return Result{At: start}
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "arthos-status")
		resp, err := client.Do(req)
		if err != nil {
			return Result{At: start, Took: time.Since(start)}
		}
		_, err = io.Copy(io.Discard, io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		if code = resp.StatusCode; err != nil {
			code = 0
		}
	}
	return Result{At: start, OK: code == c.Want, Took: time.Since(start)}
}

type board struct {
	mu      sync.RWMutex
	results [][]Result // one list per check, oldest first
}

func (b *board) round(ctx context.Context, base string) {
	got := make([]Result, len(checks))
	var wg sync.WaitGroup
	for i, c := range checks {
		wg.Go(func() { got[i] = c.run(ctx, base) })
	}
	wg.Wait()
	b.mu.Lock()
	defer b.mu.Unlock()
	for i, r := range got {
		b.results[i] = append(b.results[i], r)
		if extra := len(b.results[i]) - keep; extra > 0 {
			b.results[i] = b.results[i][extra:]
		}
	}
}

// --- what the page shows ---

type bar struct{ State, Label string }

type row struct {
	Name  string  `json:"name"`
	What  string  `json:"what"`
	State string  `json:"state"` // ok | slow | down | unknown
	Up    float64 `json:"working_pct"`
	Bars  []bar   `json:"-"`
}

type view struct {
	State   string    `json:"state"`
	Checked time.Time `json:"checked"`
	Since   time.Time `json:"since"`
	Rows    []row     `json:"checks"`
}

// state of a check now. One failed try can be the network between us, so it
// takes two in a row to call it down.
func state(rs []Result) string {
	n := len(rs)
	switch {
	case n == 0:
		return "unknown"
	case !rs[n-1].OK && (n == 1 || !rs[n-2].OK):
		return "down"
	case !rs[n-1].OK || rs[n-1].Took > slow:
		return "slow"
	}
	return "ok"
}

func (b *board) view(now time.Time) view {
	b.mu.RLock()
	defer b.mu.RUnlock()
	v := view{State: "ok"}
	rank := map[string]int{"ok": 0, "unknown": 1, "slow": 2, "down": 3}
	for i, c := range checks {
		rs := b.results[i]
		r := row{Name: c.Name, What: c.What, State: state(rs), Bars: make([]bar, bars)}
		if rank[r.State] > rank[v.State] {
			v.State = r.State
		}
		good := 0
		ok, all := make([]int, bars), make([]int, bars)
		for _, x := range rs {
			if x.OK {
				good++
			}
			if at := bars - 1 - int(now.Sub(x.At)/(30*time.Minute)); at >= 0 && at < bars {
				all[at]++
				if x.OK {
					ok[at]++
				}
			}
		}
		for j := range r.Bars {
			from := now.Add(-time.Duration(bars-j) * 30 * time.Minute).UTC().Format("15:04")
			switch {
			case all[j] == 0:
				r.Bars[j] = bar{"none", from + " UTC: not checked"}
			case ok[j] == all[j]:
				r.Bars[j] = bar{"ok", from + " UTC: working"}
			case ok[j]*2 >= all[j]:
				r.Bars[j] = bar{"slow", from + " UTC: some checks failed"}
			default:
				r.Bars[j] = bar{"down", from + " UTC: not working"}
			}
		}
		if len(rs) > 0 {
			r.Up = 100 * float64(good) / float64(len(rs))
			v.Checked, v.Since = rs[len(rs)-1].At, rs[0].At
		}
		v.Rows = append(v.Rows, r)
	}
	return v
}

//go:embed page.html
var pageHTML string

var page = template.Must(template.New("page").Funcs(template.FuncMap{
	"headline": func(s string) string {
		return map[string]string{"ok": "Everything is working", "slow": "Some parts are slow or failing now and then", "down": "Something is not working", "unknown": "Checking for the first time"}[s]
	},
	"word": func(s string) string {
		return map[string]string{"ok": "Working", "slow": "Slow", "down": "Not working", "unknown": "Checking"}[s]
	},
	"utc": func(t time.Time) string { return t.UTC().Format("2 Jan, 15:04") + " UTC" },
}).Parse(pageHTML))

func (b *board) routes(site string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("GET /status.json", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(b.view(time.Now()))
	})
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, _ *http.Request) {
		h := w.Header()
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-store")
		h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		if err := page.Execute(w, struct {
			view
			Site string
		}{b.view(time.Now()), site}); err != nil {
			log.Print("page: ", err)
		}
	})
	return mux
}

func main() {
	site := strings.TrimRight(os.Getenv("SITE_URL"), "/")
	if !strings.HasPrefix(site, "http") {
		log.Fatal("SITE_URL is the address of the Arthos website")
	}
	listen := os.Getenv("LISTEN")
	if listen == "" {
		listen = ":8080"
	}
	b := &board{results: make([][]Result, len(checks))}
	go func() {
		for {
			b.round(context.Background(), site)
			time.Sleep(every)
		}
	}()
	pages := b.routes(site)
	// With a name of its own, the page gets a free certificate from Let's Encrypt
	// on the first visit. Plain http keeps working, in case that fails.
	if name := os.Getenv("TLS_NAME"); name != "" {
		certs := &autocert.Manager{Prompt: autocert.AcceptTOS, HostPolicy: autocert.HostWhitelist(name), Cache: autocert.DirCache(os.Getenv("STATE_DIRECTORY"))}
		secure := server(":443", pages)
		secure.TLSConfig = certs.TLSConfig()
		go func() { log.Fatal(secure.ListenAndServeTLS("", "")) }()
		pages = certs.HTTPHandler(pages)
	}
	log.Print("status page on ", listen, " watching ", site)
	log.Fatal(server(listen, pages).ListenAndServe())
}

func server(listen string, h http.Handler) *http.Server {
	return &http.Server{Addr: listen, Handler: h, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: time.Minute}
}
