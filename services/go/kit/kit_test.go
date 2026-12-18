package kit

import (
	"context"
	"net"
	"net/http"
	"testing"
	"time"
)

func TestServeFinishesRequestsInProgress(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	l.Close()

	ctx, stop := context.WithCancel(context.Background())
	started := make(chan struct{})
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {})
	mux.HandleFunc("/slow", func(w http.ResponseWriter, _ *http.Request) {
		close(started)
		time.Sleep(200 * time.Millisecond)
		w.WriteHeader(http.StatusTeapot)
	})
	done := make(chan error, 1)
	go func() { done <- Serve(ctx, addr, mux) }()
	for i := 0; ; i++ {
		if r, err := http.Get("http://" + addr + "/healthz"); err == nil {
			r.Body.Close()
			break
		}
		if i > 100 {
			t.Fatal("server did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	got := make(chan int, 1)
	go func() {
		r, err := http.Get("http://" + addr + "/slow")
		if err != nil {
			got <- 0
			return
		}
		r.Body.Close()
		got <- r.StatusCode
	}()
	<-started
	stop()
	if code := <-got; code != http.StatusTeapot {
		t.Fatalf("request in progress was cut off: %d", code)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestSameKey(t *testing.T) {
	if !SameKey("a", "a") || SameKey("a", "b") || SameKey("", "a") {
		t.Fatal("wrong answer")
	}
}
