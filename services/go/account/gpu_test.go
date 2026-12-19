package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/smithy-go"
	smithyhttp "github.com/aws/smithy-go/transport/http"
)

type fakeCloud struct {
	state     string
	printed   string
	tagged    string // what Find sees
	launchErr error
	downErr   error
	launched  int
	ended     []string
}

func (f *fakeCloud) Launch(context.Context, string, string, int) (string, error) {
	if f.launchErr != nil {
		return "", f.launchErr
	}
	f.launched++
	return "i-1", nil
}
func (f *fakeCloud) Find(context.Context, string) (string, error)    { return f.tagged, f.downErr }
func (f *fakeCloud) State(context.Context, string) (string, error)   { return f.state, f.downErr }
func (f *fakeCloud) Printed(context.Context, string) (string, error) { return f.printed, nil }
func (f *fakeCloud) Terminate(_ context.Context, id string) error {
	f.ended = append(f.ended, id)
	return f.downErr
}

func TestAServerEndsWhenItsTimeIsUp(t *testing.T) {
	start := time.UnixMilli(1_000_000_000)
	g := GPUServer{ID: "a", InstanceID: "i-1", Status: gpuStarting, StartedMs: start.UnixMilli(), EndsMs: start.Add(time.Hour).UnixMilli(), USDPerHour: 0.6}
	f := &fakeCloud{state: "running"}
	ctx := context.Background()

	g, err := nextGPU(ctx, f, g, start.Add(time.Minute))
	if err != nil || g.Status != gpuRunning || g.GPU != "" || len(f.ended) != 0 {
		t.Fatalf("%+v %v", g, err)
	}
	f.printed = "boot…\nAQ-GPU[Tesla T4, 15360 MiB, 580.1]\nlogin:"
	if g, _ = nextGPU(ctx, f, g, start.Add(2*time.Minute)); g.GPU != "Tesla T4, 15360 MiB, 580.1" {
		t.Fatalf("%+v", g)
	}
	if g, _ = nextGPU(ctx, f, g, start.Add(61*time.Minute)); g.Status != gpuStopping || len(f.ended) != 1 {
		t.Fatalf("late and still running: %+v", g)
	}
	// AWS has not finished: keep asking until it is really gone.
	if g, _ = nextGPU(ctx, f, g, start.Add(62*time.Minute)); !g.active() || len(f.ended) != 2 {
		t.Fatalf("%+v", g)
	}
	f.state = "terminated"
	g, _ = nextGPU(ctx, f, g, start.Add(63*time.Minute))
	if g.active() || g.Why != "its time was up" || g.cost(0) < 0.62 || g.cost(0) > 0.64 {
		t.Fatalf("%+v costs %v", g, g.cost(0))
	}
}

func TestAServerIsNeverForgotten(t *testing.T) {
	start := time.UnixMilli(1_000_000_000)
	g := GPUServer{ID: "a", Status: gpuStarting, StartedMs: start.UnixMilli(), EndsMs: start.Add(time.Hour).UnixMilli(), USDPerHour: 0.6}
	ctx := context.Background()
	// We crashed after AWS started it: its tag leads us back.
	if got, _ := nextGPU(ctx, &fakeCloud{tagged: "i-9", state: "running"}, g, start.Add(time.Minute)); got.InstanceID != "i-9" || got.Status != gpuRunning {
		t.Fatalf("%+v", got)
	}
	// Not there yet: wait before deciding it never started.
	if got, _ := nextGPU(ctx, &fakeCloud{}, g, start.Add(time.Minute)); !got.active() {
		t.Fatalf("gave up too early: %+v", got)
	}
	if got, _ := nextGPU(ctx, &fakeCloud{}, g, start.Add(4*time.Minute)); got.active() || got.cost(0) != 0 {
		t.Fatalf("%+v", got)
	}
	// AWS does not answer: say so, never that it ended.
	g.InstanceID = "i-1"
	if got, err := nextGPU(ctx, &fakeCloud{downErr: errors.New("down")}, g, start.Add(2*time.Hour)); err == nil || !got.active() {
		t.Fatalf("%+v %v", got, err)
	}
	if got, _ := nextGPU(ctx, &fakeCloud{state: "terminated"}, g, start.Add(time.Minute)); got.Why != "it was shut down outside this page" {
		t.Fatalf("%+v", got)
	}
}

func TestBootScript(t *testing.T) {
	lines := strings.Split(bootScript(60), "\n")
	if lines[1] != "shutdown -P +60" {
		t.Fatal("the automatic end must come before anything that can fail:", lines[1])
	}
	if _, ok := gpuFrom("AQ-GPU[Tesla"); ok {
		t.Fatal("half a line is not proof")
	}
	if gpu, ok := gpuFrom("x\nAQ-GPU[none]\n"); !ok || gpu != "none" {
		t.Fatal(gpu, ok)
	}
	t.Setenv("GPU_TEST_MINUTES", "6")
	if gpuMinutes(1) != 6 {
		t.Fatal(gpuMinutes(1))
	}
	t.Setenv("GPU_TEST_MINUTES", "600") // may only shorten
	if gpuMinutes(1) != 60 {
		t.Fatal(gpuMinutes(1))
	}
}

// gpuPlatform is the other services and the table, as far as launching needs them.
func gpuPlatform(t *testing.T, cloud gpuCloud, allowed bool) (*server, map[string]string) {
	var mu sync.Mutex
	rows := map[string]string{"dev|CONN": `{"tenant":"dev","account_id":"1","region":"ap-south-1","status":"connected","proxy_base_url":"https://p"}`}
	status := map[string]string{}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /internal/may/launch_gpu", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, 200, map[string]bool{"allowed": allowed}) })
	mux.HandleFunc("GET /v1/gpus", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"cards": []map[string]any{{"instance_type": gpuType, "usd_per_hour": 0.579}}})
	})
	mux.HandleFunc("POST /internal/alerts", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		rows["alerts"] += string(b)
		mu.Unlock()
		writeJSON(w, 200, nil)
	})
	mux.HandleFunc("POST /", func(w http.ResponseWriter, r *http.Request) { // DynamoDB
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		var q struct {
			Key, Item                 map[string]map[string]string
			ConditionExpression       string
			ExpressionAttributeValues map[string]map[string]string
		}
		_ = json.Unmarshal(body, &q)
		w.Header().Set("Content-Type", "application/x-amz-json-1.0")
		if strings.HasSuffix(r.Header.Get("X-Amz-Target"), ".GetItem") {
			out := map[string]any{}
			if d, ok := rows[q.Key["pk"]["S"]+"|"+q.Key["sk"]["S"]]; ok {
				out["Item"] = map[string]any{"data": map[string]string{"S": d}}
			}
			_ = json.NewEncoder(w).Encode(out)
			return
		}
		key := q.Item["pk"]["S"] + "|" + q.Item["sk"]["S"]
		isNew := strings.HasPrefix(q.ConditionExpression, "attribute_not_exists") && rows[key] == ""
		if !isNew && status[key] != q.ExpressionAttributeValues[":was"]["S"] {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"__type":"com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException"}`))
			return
		}
		rows[key], status[key] = q.Item["data"]["S"], q.Item["status"]["S"]
		_, _ = w.Write([]byte("{}"))
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	db := dynamodb.New(dynamodb.Options{Region: "x", BaseEndpoint: &srv.URL, Credentials: credentials.NewStaticCredentialsProvider("a", "b", ""), Retryer: aws.NopRetryer{}})
	return &server{db: db, http: srv.Client(), limitURL: srv.URL, optimiseURL: srv.URL, notifyURL: srv.URL, cloud: func(Connection) gpuCloud { return cloud }}, rows
}

func ask(h http.HandlerFunc, body string) (int, string) {
	w, r := httptest.NewRecorder(), httptest.NewRequest("POST", "/", strings.NewReader(body))
	r.Header.Set("x-aq-user", "asha@acme.test")
	h(w, r)
	return w.Code, w.Body.String()
}

func TestLaunchAndStop(t *testing.T) {
	f := &fakeCloud{state: "running"}
	s, _ := gpuPlatform(t, f, true)
	const yes = `{"tenant":"dev","hours":1,"usd_per_hour":0.579}`
	for _, bad := range []string{`{"hours":0,"usd_per_hour":1}`, `{"hours":4,"usd_per_hour":1}`, `x`} {
		if code, _ := ask(s.launchGPU, bad); code != 400 {
			t.Fatal(bad, code)
		}
	}
	if code, body := ask(s.launchGPU, `{"tenant":"dev","hours":1,"usd_per_hour":0.4}`); code != 409 || !strings.Contains(body, "price") {
		t.Fatal("started at a price nobody agreed to:", code, body)
	}
	if code, body := ask(s.launchGPU, yes); code != 200 || !strings.Contains(body, "i-1") {
		t.Fatal(code, body)
	}
	if code, body := ask(s.launchGPU, yes); code != 409 || f.launched != 1 {
		t.Fatal("a second click started a second server:", code, body, f.launched)
	}
	if code, body := ask(s.stopGPU, `{"tenant":"dev"}`); code != 200 || len(f.ended) != 1 || !strings.Contains(body, "stopped by asha@acme.test") {
		t.Fatal(code, body)
	}
	f.state = "terminated"
	g, _, _ := s.loadGPU(context.Background(), "dev")
	if g = s.refreshGPU(context.Background(), "dev", g); g.active() {
		t.Fatalf("%+v", g)
	}
	if code, _ := ask(s.launchGPU, yes); code != 200 || f.launched != 2 {
		t.Fatal("cannot launch again after the first one ended:", code)
	}
}

func TestLaunchRefusals(t *testing.T) {
	const yes = `{"tenant":"dev","hours":1,"usd_per_hour":0.579}`
	s, _ := gpuPlatform(t, &fakeCloud{}, false)
	if code, _ := ask(s.launchGPU, yes); code != 403 {
		t.Fatal("a viewer started a server:", code)
	}
	if code, _ := ask(s.stopGPU, yes); code != 403 {
		t.Fatal(code)
	}
	for code, want := range map[string]string{"UnauthorizedOperation": "AllowGpuLaunch", "VcpuLimitExceeded": "limit", "InsufficientInstanceCapacity": "no free"} {
		f := &fakeCloud{launchErr: &smithy.GenericAPIError{Code: code}}
		s, _ := gpuPlatform(t, f, true)
		if got, body := ask(s.launchGPU, yes); got != 409 || !strings.Contains(body, want) {
			t.Fatal(code, got, body)
		}
		if g, _, _ := s.loadGPU(context.Background(), "dev"); g.active() {
			t.Fatal("a refused launch blocks the next one:", code)
		}
	}
	// No answer is not a no: keep watching.
	s, _ = gpuPlatform(t, &fakeCloud{launchErr: errors.New("timeout")}, true)
	ask(s.launchGPU, yes)
	if g, _, _ := s.loadGPU(context.Background(), "dev"); !g.active() {
		t.Fatal("a server may be running and nobody looks")
	}
}

// slowCloud takes its time to stop a server, as AWS did in our first real test.
type slowCloud struct {
	fakeCloud
	asked, answer chan struct{}
}

func (c *slowCloud) Terminate(context.Context, string) error {
	close(c.asked)
	<-c.answer
	return nil
}

func TestASlowStopIsReportedOnceWithItsReason(t *testing.T) {
	c := &slowCloud{fakeCloud: fakeCloud{state: "running"}, asked: make(chan struct{}), answer: make(chan struct{})}
	s, rows := gpuPlatform(t, c, true)
	ctx := context.Background()
	ask(s.launchGPU, `{"tenant":"dev","hours":1,"usd_per_hour":0.579}`)
	done := make(chan string)
	go func() { _, body := ask(s.stopGPU, `{"tenant":"dev"}`); done <- body }()
	<-c.asked
	g, _, _ := s.loadGPU(ctx, "dev")
	if g.Status != gpuStopping {
		t.Fatalf("AWS has not answered yet, and the page still says %s", g.Status)
	}
	c.state = "shutting-down"
	var all sync.WaitGroup
	for range 5 { // five open pages notice at once
		all.Go(func() { s.refreshGPU(ctx, "dev", g) })
	}
	all.Wait()
	close(c.answer)
	<-done
	if n := strings.Count(rows["alerts"], "server ended"); n != 1 || !strings.Contains(rows["alerts"], "stopped by asha@acme.test") {
		t.Fatalf("reported %d times: %s", n, rows["alerts"])
	}
}

func TestAStopThatAWSNeverConfirmedIsRepeated(t *testing.T) {
	f := &fakeCloud{state: "running"}
	start := time.UnixMilli(1_000_000_000)
	g := GPUServer{ID: "a", InstanceID: "i-1", Status: gpuStopping, Why: "stopped by asha", StartedMs: start.UnixMilli(), StopMs: start.UnixMilli(), EndsMs: start.Add(time.Hour).UnixMilli()}
	if g, _ = nextGPU(context.Background(), f, g, start.Add(time.Minute)); len(f.ended) != 0 {
		t.Fatal("AWS is still busy with the first one")
	}
	if g, _ = nextGPU(context.Background(), f, g, start.Add(2*time.Minute)); len(f.ended) != 1 || g.Why != "stopped by asha" {
		t.Fatalf("%+v", g)
	}
}

// Only a clear no from AWS means that nothing was started.
func TestWhichLaunchErrorsAreClear(t *testing.T) {
	answer := func(status int, code string) (error, smithy.APIError) {
		api := &smithy.GenericAPIError{Code: code}
		return &smithyhttp.ResponseError{Response: &smithyhttp.Response{Response: &http.Response{StatusCode: status}}, Err: api}, api
	}
	for _, c := range []struct {
		status int
		code   string
		want   bool
	}{
		{403, "UnauthorizedOperation", false}, {400, "VcpuLimitExceeded", false},
		{500, "InsufficientInstanceCapacity", false}, {503, "RequestLimitExceeded", false},
		{500, "InternalError", true}, {503, "Unavailable", true}, {502, "SomethingNew", true},
	} {
		if err, api := answer(c.status, c.code); unsure(err, api) != c.want {
			t.Errorf("%d %s: unsure should be %v", c.status, c.code, c.want)
		}
	}
}
