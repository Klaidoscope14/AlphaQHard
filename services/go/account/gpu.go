package main

// "Launch for me": starts one small GPU server in the customer's own account,
// for a few hours at most. It costs the customer real money, so three things
// end it, each without the others:
//   1. the server deletes itself when its time is up, even if we are down;
//   2. we check every minute and delete it if it is late;
//   3. Stop now.
// It has no public address, so nobody can reach it from outside. The proof that
// the GPU works comes from what the server prints while it starts.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit/tenants"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/smithy-go"
	smithyhttp "github.com/aws/smithy-go/transport/http"
	"github.com/google/uuid"
)

const (
	// The only type the customer's stack lets us start (infra/customer/stack.go).
	gpuType     = "g4dn.xlarge"
	gpuMaxHours = 3
)

// What a launched server is doing.
const (
	gpuStarting = "starting"
	gpuRunning  = "running"
	gpuStopping = "stopping"
	gpuEnded    = "ended"
)

// GPUServer is the customer's latest launched server. There is never more than one.
type GPUServer struct {
	ID         string  `json:"id"` // ours; also makes a repeated request start nothing new
	InstanceID string  `json:"instance_id,omitempty"`
	Type       string  `json:"type"`
	Region     string  `json:"region"`
	Status     string  `json:"status"`
	By         string  `json:"by"`
	StartedMs  int64   `json:"started_ms"`
	EndsMs     int64   `json:"ends_ms"`
	EndedMs    int64   `json:"ended_ms,omitempty"`
	StopMs     int64   `json:"stop_ms,omitempty"` // when we last asked AWS to end it
	Why        string  `json:"why,omitempty"`     // why it ended
	USDPerHour float64 `json:"usd_per_hour"`
	GPU        string  `json:"gpu,omitempty"`  // what nvidia-smi said on the server
	Note       string  `json:"note,omitempty"` // a problem the owner should know about
}

func (g GPUServer) active() bool { return g.Status != gpuEnded }

// cost so far: by the second, as AWS charges. The disk adds about a cent an hour.
func (g GPUServer) cost(now int64) float64 {
	end := now
	if g.EndedMs > 0 {
		end = g.EndedMs
	}
	return g.USDPerHour * float64(max(0, end-g.StartedMs)) / 3_600_000
}

// gpuCloud starts and ends servers. EC2 in the customer's account (gpu_ec2.go); tests put a stand-in here.
type gpuCloud interface {
	Launch(ctx context.Context, id, tenant string, minutes int) (instanceID string, err error)
	// Find looks for a server we started but did not write down ("" = none).
	Find(ctx context.Context, id string) (string, error)
	// State: pending, running, shutting-down, terminated, stopping, stopped, or "" if AWS does not know it.
	State(ctx context.Context, instanceID string) (string, error)
	// Printed returns what the server wrote while it started.
	Printed(ctx context.Context, instanceID string) (string, error)
	Terminate(ctx context.Context, instanceID string) error
}

// bootScript runs as root on the first start. The shutdown comes first, so it
// is set even if everything after it fails; "shutdown" deletes the server,
// because we start it that way.
func bootScript(minutes int) string {
	return fmt.Sprintf(`#!/bin/bash
shutdown -P +%d
for try in $(seq 30); do
  gpu=$(nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader 2>/dev/null) && break
  sleep 4
done
echo "AQ-GPU[${gpu:-none}]" > /dev/console
`, minutes)
}

// gpuFrom reads the line bootScript prints. ok is false until it is there.
func gpuFrom(printed string) (string, bool) {
	_, rest, found := strings.Cut(printed, "AQ-GPU[")
	gpu, _, closed := strings.Cut(rest, "]")
	return strings.TrimSpace(gpu), found && closed
}

// gpuMinutes is how long a server may live. GPU_TEST_MINUTES shortens it, to
// try the automatic end without paying for an hour.
func gpuMinutes(hours int) int {
	if n, err := strconv.Atoi(os.Getenv("GPU_TEST_MINUTES")); err == nil && n > 0 && n < hours*60 {
		return n
	}
	return hours * 60
}

// explainGPU turns AWS's refusals into something to act on.
func explainGPU(err error) string {
	var why refusal
	if errors.As(err, &why) {
		return why.Error()
	}
	var api smithy.APIError
	if errors.As(err, &api) {
		switch code := api.ErrorCode(); {
		case code == "UnauthorizedOperation" || strings.Contains(code, "AccessDenied"):
			return "Your AWS stack does not allow GPU launches. In AWS CloudFormation, open our stack, choose Update, and set AllowGpuLaunch to yes."
		case code == "VcpuLimitExceeded":
			return "Your AWS account's GPU limit is used up or too low. If you stopped a server a moment ago, wait a few minutes: AWS counts it until it is gone. Otherwise ask AWS to raise the limit for G and VT instances to 4 or more."
		case code == "InsufficientInstanceCapacity":
			return "AWS has no free " + gpuType + " in this region right now. Try again later; nothing was started."
		}
	}
	return "AWS refused or did not answer. Nothing was written down as started; check again in a minute."
}

// --- storage: connections table, sk = GPU ---

func (s *server) loadGPU(ctx context.Context, tenant string) (GPUServer, bool, error) {
	out, err := s.db.GetItem(ctx, &dynamodb.GetItemInput{TableName: aws.String(connectionsTable), ConsistentRead: aws.Bool(true), Key: map[string]ddbtypes.AttributeValue{
		"pk": &ddbtypes.AttributeValueMemberS{Value: tenant}, "sk": &ddbtypes.AttributeValueMemberS{Value: "GPU"},
	}})
	if err != nil {
		return GPUServer{}, false, err
	}
	var g GPUServer
	d, ok := out.Item["data"].(*ddbtypes.AttributeValueMemberS)
	if !ok {
		return g, false, nil
	}
	return g, true, json.Unmarshal([]byte(d.Value), &g)
}

var (
	errGPUBusy    = errors.New("a server is already running")
	errGPUChanged = errors.New("someone else just changed it")
)

// saveGPU stores a server. A new one (was = "") only if the last one has ended,
// so two clicks can never mean two servers. A known one only if its status is
// still what we read, so of several checks at once exactly one reports a change.
func (s *server) saveGPU(ctx context.Context, tenant string, g GPUServer, was string) error {
	data, _ := json.Marshal(g)
	in := &dynamodb.PutItemInput{
		TableName: aws.String(connectionsTable),
		Item: map[string]ddbtypes.AttributeValue{
			"pk": &ddbtypes.AttributeValueMemberS{Value: tenant}, "sk": &ddbtypes.AttributeValueMemberS{Value: "GPU"},
			"data":   &ddbtypes.AttributeValueMemberS{Value: string(data)},
			"status": &ddbtypes.AttributeValueMemberS{Value: g.Status},
			"server": &ddbtypes.AttributeValueMemberS{Value: g.ID},
		},
		ConditionExpression:      aws.String("#s = :was AND #id = :id"),
		ExpressionAttributeNames: map[string]string{"#s": "status", "#id": "server"},
		ExpressionAttributeValues: map[string]ddbtypes.AttributeValue{
			":was": &ddbtypes.AttributeValueMemberS{Value: was}, ":id": &ddbtypes.AttributeValueMemberS{Value: g.ID},
		},
	}
	if was == "" {
		in.ConditionExpression = aws.String("attribute_not_exists(pk) OR #s = :was")
		in.ExpressionAttributeNames = map[string]string{"#s": "status"}
		in.ExpressionAttributeValues = map[string]ddbtypes.AttributeValue{":was": &ddbtypes.AttributeValueMemberS{Value: gpuEnded}}
	}
	_, err := s.db.PutItem(ctx, in)
	var lost *ddbtypes.ConditionalCheckFailedException
	if errors.As(err, &lost) {
		if was == "" {
			return errGPUBusy
		}
		return errGPUChanged
	}
	return err
}

// --- the life of a server ---

// nextGPU works out what a server is doing now, and ends it if its time is up.
func nextGPU(ctx context.Context, cloud gpuCloud, g GPUServer, now time.Time) (GPUServer, error) {
	ms := now.UnixMilli()
	end := func(why string) GPUServer {
		g.Status, g.EndedMs, g.Note = gpuEnded, ms, ""
		if g.Why == "" {
			g.Why = why
		}
		return g
	}
	if g.InstanceID == "" {
		// We stopped between asking AWS and writing down its answer.
		id, err := cloud.Find(ctx, g.ID)
		if err != nil {
			return g, err
		}
		if id == "" {
			if ms-g.StartedMs > 3*60_000 {
				g.USDPerHour = 0
				return end("it never started"), nil
			}
			return g, nil
		}
		g.InstanceID = id
	}
	state, err := cloud.State(ctx, g.InstanceID)
	if err != nil {
		return g, err
	}
	g.Note = ""
	late := ms >= g.EndsMs
	switch state {
	case "terminated", "shutting-down":
		if late || ms >= g.EndsMs-60_000 {
			return end("its time was up"), nil
		}
		return end("it was shut down outside this page"), nil
	case "":
		// A brand-new server can be unknown to AWS for a moment.
		if ms-g.StartedMs > 3*60_000 {
			return end("AWS no longer knows it"), nil
		}
		return g, nil
	case "running":
		if g.Status == gpuStarting {
			g.Status = gpuRunning
		}
		if g.GPU == "" {
			if text, err := cloud.Printed(ctx, g.InstanceID); err != nil {
				slog.Warn("could not read what the GPU server printed", "err", err)
			} else if gpu, ok := gpuFrom(text); ok {
				g.GPU = gpu
			}
		}
	}
	// Late, or a stop that AWS never confirmed: ask (again). Asking twice is harmless.
	if late || (g.Status == gpuStopping && ms-g.StopMs > 90_000) {
		if err := cloud.Terminate(ctx, g.InstanceID); err != nil {
			return g, err
		}
		if g.Why == "" {
			g.Why = "its time was up"
		}
		g.Status, g.StopMs = gpuStopping, ms
	}
	return g, nil
}

// refreshGPU brings the stored server up to date and tells the customer when it ends.
func (s *server) refreshGPU(ctx context.Context, tenant string, g GPUServer) GPUServer {
	was := g
	c, _, err := s.load(ctx, tenant)
	if err == nil {
		g, err = nextGPU(ctx, s.cloud(c), g, time.Now())
	}
	if err != nil {
		slog.Error("could not check the GPU server", "tenant", tenant, "instance", g.InstanceID, "err", err)
		g.Note = "We cannot reach this server right now. It still shuts itself down when its time is up; you can also terminate it in the AWS console."
	}
	if g == was {
		return g
	}
	if err := s.saveGPU(ctx, tenant, g, was.Status); errors.Is(err, errGPUChanged) {
		// Another check or a Stop was first: theirs is the truth, and they report it.
		if latest, ok, err := s.loadGPU(ctx, tenant); err == nil && ok {
			return latest
		}
		return was
	} else if err != nil {
		slog.Warn("could not store the GPU server", "tenant", tenant, "err", err)
		return g
	}
	if was.active() && !g.active() {
		slog.Info("gpu server ended", "tenant", tenant, "instance", g.InstanceID, "why", g.Why)
		text := fmt.Sprintf("The %s server ended: %s. It cost about $%.2f.", g.Type, g.Why, g.cost(g.EndedMs))
		s.writeDown(ctx, tenant, "Arthos", "*", text)
		s.alert(ctx, tenant, "gpu-server", "info", "gpu", text)
	}
	return g
}

// watchGPUs is the second safety net: every minute, end what is late.
func (s *server) watchGPUs(ctx context.Context, customers *tenants.List, every time.Duration) {
	for {
		for _, t := range customers.Get(ctx) {
			if g, ok, err := s.loadGPU(ctx, t); err != nil {
				slog.Warn("could not read the GPU server", "tenant", t, "err", err)
			} else if ok && g.active() {
				s.refreshGPU(ctx, t, g)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}

// gpuPrice asks the optimisation service, which reads AWS's price list.
func (s *server) gpuPrice(ctx context.Context, tenant string) (float64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.optimiseURL+"/v1/gpus?tenant="+url.QueryEscape(tenant), nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("x-api-key", s.apiKey)
	resp, err := (&http.Client{Timeout: 60 * time.Second}).Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	var got struct {
		Cards []struct {
			Type  string  `json:"instance_type"`
			Price float64 `json:"usd_per_hour"`
		} `json:"cards"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
		return 0, err
	}
	for _, c := range got.Cards {
		if c.Type == gpuType && c.Price > 0 {
			return c.Price, nil
		}
	}
	return 0, errors.New("no price for " + gpuType)
}

// GPULimits are how many vCPUs of GPU servers the customer's own account may run.
type GPULimits struct {
	GandVT float64 `json:"g_and_vt_vcpus"`
	P      float64 `json:"p_vcpus"`
	at     time.Time
}

// gpuLimits asks the customer's account, at most every ten minutes. nil: not known.
func (s *server) gpuLimits(ctx context.Context, tenant string) *GPULimits {
	c, _, err := s.load(ctx, tenant)
	if err != nil || c.Status != "connected" || s.limits == nil {
		return nil
	}
	key := tenant + " " + c.AccountID
	if had, ok := s.limitCache.Load(key); ok && time.Since(had.(*GPULimits).at) < 10*time.Minute {
		return had.(*GPULimits)
	}
	got, err := s.limits(ctx, c)
	if err != nil {
		slog.Warn("could not read the customer's GPU limits", "tenant", tenant, "err", err)
		return nil
	}
	got.at = time.Now()
	s.limitCache.Store(key, &got)
	return &got
}

// --- API ---

func (s *server) showGPU(w http.ResponseWriter, g *GPUServer, limits *GPULimits) {
	out := map[string]any{"server": nil, "type": gpuType, "max_hours": gpuMaxHours, "limits": limits}
	if g != nil {
		out["server"], out["cost_usd"] = g, g.cost(time.Now().UnixMilli())
	}
	writeJSON(w, http.StatusOK, out)
}

// GET /v1/gpu?tenant=dev
func (s *server) getGPU(w http.ResponseWriter, r *http.Request) {
	tenant := envOr(r.URL.Query().Get("tenant"), "dev")
	g, ok, err := s.loadGPU(r.Context(), tenant)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	limits := s.gpuLimits(r.Context(), tenant)
	if !ok {
		s.showGPU(w, nil, limits)
		return
	}
	if g.active() {
		g = s.refreshGPU(r.Context(), tenant, g)
	}
	s.showGPU(w, &g, limits)
}

// unsure: AWS failed on its side, so a server may have started after all.
// "No capacity" and "too many requests" come as server errors too, but are a clear no.
func unsure(err error, api smithy.APIError) bool {
	var resp *smithyhttp.ResponseError
	failed := errors.As(err, &resp) && resp.HTTPStatusCode() >= 500
	switch code := api.ErrorCode(); {
	case strings.HasPrefix(code, "Insufficient"), code == "RequestLimitExceeded":
		return false
	case code == "InternalError", code == "InternalFailure", code == "ServiceUnavailable", code == "Unavailable":
		return true
	}
	return failed
}

func (s *server) mayLaunch(w http.ResponseWriter, r *http.Request, tenant string) bool {
	allowed, err := s.may(r, tenant, "launch_gpu", "*")
	if err != nil {
		slog.Warn("could not check permission", "err", err)
		fail(w, http.StatusServiceUnavailable, "could not check your permission; try again")
	} else if !allowed {
		fail(w, http.StatusForbidden, "only admins may do this")
	}
	return err == nil && allowed
}

// POST /v1/gpu/launch {tenant, hours, usd_per_hour}: usd_per_hour is the price the person agreed to.
func (s *server) launchGPU(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tenant     string  `json:"tenant"`
		Hours      int     `json:"hours"`
		USDPerHour float64 `json:"usd_per_hour"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req) != nil || req.Hours < 1 || req.Hours > gpuMaxHours {
		fail(w, http.StatusBadRequest, fmt.Sprintf("hours must be 1 to %d", gpuMaxHours))
		return
	}
	if !s.mayLaunch(w, r, envOr(req.Tenant, "dev")) {
		return
	}
	// Once asked for, finish it even if the browser goes away.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*time.Minute)
	defer cancel()
	tenant, by := envOr(req.Tenant, "dev"), r.Header.Get("x-aq-user")
	c, ok := s.connected(w, ctx, tenant)
	if !ok {
		return
	}
	price, err := s.gpuPrice(ctx, tenant)
	if err != nil {
		slog.Warn("no GPU price", "err", err)
		fail(w, http.StatusServiceUnavailable, "we could not read the price, so nothing was started")
		return
	}
	if price > req.USDPerHour*1.01 {
		fail(w, http.StatusConflict, fmt.Sprintf("the price is now $%.3f an hour; look again before you launch", price))
		return
	}
	now, minutes := time.Now(), gpuMinutes(req.Hours)
	g := GPUServer{ID: uuid.NewString(), Type: gpuType, Region: c.Region, Status: gpuStarting, By: by, USDPerHour: price,
		StartedMs: now.UnixMilli(), EndsMs: now.Add(time.Duration(minutes) * time.Minute).UnixMilli()}
	// Written down before AWS is asked, so a crash can never leave a server nobody watches.
	if err := s.saveGPU(ctx, tenant, g, ""); errors.Is(err, errGPUBusy) {
		fail(w, http.StatusConflict, "a GPU server is already running; stop it first")
		return
	} else if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	id, err := s.cloud(c).Launch(ctx, g.ID, tenant, minutes)
	if err != nil {
		slog.Warn("gpu launch refused", "tenant", tenant, "err", err)
		var api smithy.APIError
		if why := refusal(""); (errors.As(err, &api) && !unsure(err, api)) || errors.As(err, &why) {
			// A clear no: nothing runs. Anything else is found by its tag within a minute.
			g.Status, g.EndedMs, g.Why, g.USDPerHour = gpuEnded, time.Now().UnixMilli(), "it never started", 0
			_ = s.saveGPU(ctx, tenant, g, gpuStarting)
		}
		fail(w, http.StatusConflict, explainGPU(err))
		return
	}
	g.InstanceID = id
	if err := s.saveGPU(ctx, tenant, g, gpuStarting); err != nil {
		slog.Error("gpu server started but not written down; it is found by its tag", "tenant", tenant, "instance", id, "err", err)
	}
	slog.Info("gpu server started", "tenant", tenant, "instance", id, "minutes", minutes, "user", by)
	s.writeDown(ctx, tenant, by, "*", fmt.Sprintf("Launched a %s server for at most %d minutes ($%.3f an hour)", gpuType, minutes, price))
	s.showGPU(w, &g, nil)
}

// POST /v1/gpu/stop {tenant}
func (s *server) stopGPU(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tenant string `json:"tenant"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req) != nil {
		fail(w, http.StatusBadRequest, "bad json")
		return
	}
	if !s.mayLaunch(w, r, envOr(req.Tenant, "dev")) {
		return
	}
	ctx, tenant := context.WithoutCancel(r.Context()), envOr(req.Tenant, "dev")
	g, ok, err := s.loadGPU(ctx, tenant)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	if !ok || !g.active() {
		fail(w, http.StatusConflict, "no GPU server is running")
		return
	}
	c, _, err := s.load(ctx, tenant)
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	cloud := s.cloud(c)
	if g.InstanceID == "" {
		if g.InstanceID, err = cloud.Find(ctx, g.ID); err == nil && g.InstanceID == "" {
			fail(w, http.StatusConflict, "it is still starting; try again in a few seconds")
			return
		}
	}
	// Written down first: AWS can take half a minute to answer, and the page should say so.
	was := g
	g.Status, g.Why, g.StopMs = gpuStopping, "stopped by "+r.Header.Get("x-aq-user"), time.Now().UnixMilli()
	if err == nil {
		if saved := s.saveGPU(ctx, tenant, g, was.Status); errors.Is(saved, errGPUChanged) {
			fail(w, http.StatusConflict, "it just changed; look again")
			return
		}
		err = cloud.Terminate(ctx, g.InstanceID)
	}
	if err != nil {
		_ = s.saveGPU(ctx, tenant, was, gpuStopping) // not stopped: do not pretend
		slog.Error("could not stop the GPU server", "tenant", tenant, "instance", g.InstanceID, "err", err)
		fail(w, http.StatusBadGateway, "AWS did not confirm the stop. Try again, or terminate "+g.InstanceID+" in the AWS console.")
		return
	}
	s.showGPU(w, &g, nil)
}
