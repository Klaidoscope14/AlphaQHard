// Package kit has the start and stop code every Go service shares.
package kit

import (
	"context"
	"crypto/subtle"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// HealthcheckIfAsked handles `service healthcheck`: ask the running service
// for /healthz, then exit 0 or 1. ECS runs it inside the container, which has
// no shell or curl. Call it first in main.
func HealthcheckIfAsked(listen string) {
	if len(os.Args) < 2 || os.Args[1] != "healthcheck" {
		return
	}
	_, port, err := net.SplitHostPort(listen)
	if err != nil {
		os.Exit(1)
	}
	client := http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + port + "/healthz")
	if err != nil || resp.StatusCode != http.StatusOK {
		os.Exit(1)
	}
	os.Exit(0)
}

// SameKey compares API keys without leaking, through timing, how much matched.
func SameKey(got, want string) bool {
	return subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

// StopContext ends when the service is asked to stop (Ctrl+C, or SIGTERM from ECS).
func StopContext() (context.Context, context.CancelFunc) {
	return signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
}

// Serve answers requests until ctx ends, then finishes those in progress.
func Serve(ctx context.Context, listen string, h http.Handler) error {
	srv := &http.Server{
		Addr: listen, Handler: h,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute,
		MaxHeaderBytes: 64 << 10,
	}
	stopped := make(chan error, 1)
	go func() {
		<-ctx.Done()
		slog.Info("stopping: finishing requests in progress")
		wait, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		stopped <- srv.Shutdown(wait)
	}()
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return <-stopped
}
