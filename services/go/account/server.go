package main

// Account service: the Connect wizard's backend.
//
//   POST /v1/connect/start   account ID -> one-click CloudFormation link
//   GET  /v1/connect/status  has the customer's stack finished? (we try its role)
//   GET  /v1/discover        Lambda functions, ECS services and EKS apps, scored for AI clues
//   POST /v1/connect/apps    point the ticked apps' AI address at the proxy (on EKS: check that the owner did)
//   GET  /v1/connect/apps    connected apps, and whether a deploy disconnected one
//   PUT  /v1/connect/apps    keep an app's version label up to date (opt-in)
//   POST /v1/disconnect/apps put their own address back
//   GET  /v1/rollback        versions an app can change to
//   POST /v1/rollback        change to one of them (admins)
//   GET/PUT/DELETE /v1/team  the people of one customer (admins change)
//   POST /v1/signup          a workspace for someone who just signed up
//   GET  /v1/gpu             the GPU server we started for a customer, if any
//   POST /v1/gpu/launch      start one for a few hours (admins)
//   POST /v1/gpu/stop        end it now (admins)
//
// We only ever act inside the customer's account through the role their
// stack creates, which trusts our account with a per-customer external ID.

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit"
	"github.com/Klaidoscope14/AlphaQHard/services/go/kit/tenants"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials/stscreds"
	"github.com/aws/aws-sdk-go-v2/service/cloudformation"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/ec2"
	"github.com/aws/aws-sdk-go-v2/service/ecs"
	"github.com/aws/aws-sdk-go-v2/service/iam"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	lambdatypes "github.com/aws/aws-sdk-go-v2/service/lambda/types"
	"github.com/aws/aws-sdk-go-v2/service/sts"
	"github.com/google/uuid"
)

const connectionsTable = "connections"

// Connection is one customer AWS account linked to a tenant.
type Connection struct {
	Tenant       string `json:"tenant"`
	AccountID    string `json:"account_id"`
	Region       string `json:"region"`
	ExternalID   string `json:"external_id"`
	Status       string `json:"status"` // waiting | connected
	ProxyBaseURL string `json:"proxy_base_url,omitempty"`
	Provider     string `json:"provider,omitempty"` // hive | openai | other
	Upstream     string `json:"upstream,omitempty"` // the provider's address
	CreatedMs    int64  `json:"created_ms"`
	// Hash of the customer's API key, to revoke it if they connect afresh.
	KeyHash string `json:"key_hash,omitempty"`
	// Whether they chose to let us start a GPU server. Their stack decides.
	AllowGPU bool `json:"allow_gpu,omitempty"`
}

// public is what the dashboard may show: no secrets.
func (c Connection) public() map[string]any {
	return map[string]any{"account_id": c.AccountID, "region": c.Region, "status": c.Status, "created_ms": c.CreatedMs, "provider": envOr(c.Provider, "hive")}
}

// stored is Connection plus the secret, for the table only.
type stored struct {
	Connection
	Secret string `json:"proxy_secret"`
}

type server struct {
	db          *dynamodb.Client
	aws         aws.Config // our platform's own credentials
	apiKey      string
	platformAcc string
	platformAPI string
	templateURL string
	upstream    string
	notifyURL   string
	optimiseURL string
	cloud       func(Connection) gpuCloud
	limits      func(context.Context, Connection) (GPULimits, error)
	limitCache  sync.Map // of *GPULimits
	limitURL    string
	region      string // ours; a customer's Lambda code must come from the same region
	codeBucket  string
	people      people // nil: no sign-in service here
	http        *http.Client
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

func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (s *server) authed(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !kit.SameKey(r.Header.Get("x-api-key"), s.apiKey) {
			fail(w, http.StatusUnauthorized, "bad api key")
			return
		}
		h(w, r)
	}
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// --- connections table ---

func (s *server) save(ctx context.Context, c Connection, secret string) error {
	data, _ := json.Marshal(stored{c, secret})
	_, err := s.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(connectionsTable),
		Item: map[string]ddbtypes.AttributeValue{
			"pk":   &ddbtypes.AttributeValueMemberS{Value: c.Tenant},
			"sk":   &ddbtypes.AttributeValueMemberS{Value: "CONN"},
			"data": &ddbtypes.AttributeValueMemberS{Value: string(data)},
		},
	})
	return err
}

var errNoConnection = errors.New("no AWS account connected yet: start with /v1/connect/start")

func (s *server) load(ctx context.Context, tenant string) (Connection, string, error) {
	out, err := s.db.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(connectionsTable),
		Key: map[string]ddbtypes.AttributeValue{
			"pk": &ddbtypes.AttributeValueMemberS{Value: tenant},
			"sk": &ddbtypes.AttributeValueMemberS{Value: "CONN"},
		},
	})
	if err != nil {
		return Connection{}, "", err
	}
	d, ok := out.Item["data"].(*ddbtypes.AttributeValueMemberS)
	if !ok {
		return Connection{}, "", errNoConnection
	}
	var st stored
	if err := json.Unmarshal([]byte(d.Value), &st); err != nil {
		return Connection{}, "", err
	}
	return st.Connection, st.Secret, nil
}

// role is the one the customer's stack made for us.
func (c Connection) role() string {
	return fmt.Sprintf("arn:aws:iam::%s:role/%s", c.AccountID, RoleName(c.Tenant))
}

// customerConfig borrows the role in the customer's account.
func (s *server) customerConfig(c Connection) aws.Config {
	cfg := s.aws.Copy()
	cfg.Region = c.Region
	cfg.Credentials = aws.NewCredentialsCache(stscreds.NewAssumeRoleProvider(sts.NewFromConfig(s.aws), c.role(), func(o *stscreds.AssumeRoleOptions) {
		o.ExternalID = aws.String(c.ExternalID)
		o.RoleSessionName = "aq-platform"
		o.Duration = 15 * time.Minute
	}))
	return cfg
}

// --- handlers ---

// POST /v1/connect/start {tenant, account_id, region, provider, upstream, replace}
//
// Asking again for the same account gives the same link, so a stack that is
// already being created keeps working. Moving to another account needs
// replace=true once connected, and revokes the old key.
func (s *server) start(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tenant    string `json:"tenant"`
		AccountID string `json:"account_id"`
		Region    string `json:"region"`
		Replace   bool   `json:"replace"`
		Provider  string `json:"provider"`
		Upstream  string `json:"upstream"`
		AllowGPU  bool   `json:"allow_gpu"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || !ValidAccountID(req.AccountID) {
		fail(w, http.StatusBadRequest, "account_id must be the 12-digit AWS account ID")
		return
	}
	region := envOr(req.Region, s.region)
	if region != s.region {
		fail(w, http.StatusBadRequest, "for now we can only connect accounts in "+s.region)
		return
	}
	provider, upstream, ok := providerFor(req.Provider, req.Upstream, s.upstream)
	if !ok {
		fail(w, http.StatusBadRequest, "choose hive, openai, or another provider with its https address")
		return
	}
	ctx, tenant := r.Context(), envOr(req.Tenant, "dev")
	if !s.adminOnly(w, r, tenant) {
		return
	}
	c, secret, err := s.load(ctx, tenant)
	if err != nil && !errors.Is(err, errNoConnection) {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	if err == nil && c.Status == "connected" && !req.Replace {
		fail(w, http.StatusConflict, "an AWS account is already connected")
		return
	}
	var leftBehind []string
	if err != nil || c.AccountID != req.AccountID || c.Region != region || req.Replace {
		if g, ok, err := s.loadGPU(ctx, tenant); err == nil && ok && g.active() {
			fail(w, http.StatusConflict, "stop the GPU server in the old account first; we could not reach it any more")
			return
		}
		if c.KeyHash != "" {
			if err := s.revokeKey(ctx, c.KeyHash); err != nil {
				fail(w, http.StatusServiceUnavailable, "storage unavailable")
				return
			}
		}
		// Apps in the old account are no longer ours to watch. They still use the
		// old proxy, which refuses calls from now on.
		if old, err := s.apps(ctx, tenant); err == nil {
			for _, a := range old {
				leftBehind = append(leftBehind, Label(a.Function))
				_ = s.forgetApp(ctx, tenant, a.Function)
			}
		}
		c = Connection{Tenant: tenant, AccountID: req.AccountID, Region: region, ExternalID: uuid.NewString(), Status: "waiting", CreatedMs: time.Now().UnixMilli()}
		secret = randomHex(16)
	}
	c.Provider, c.Upstream, c.AllowGPU = provider, upstream, req.AllowGPU
	allowGPU := "no"
	if c.AllowGPU {
		allowGPU = "yes"
	}
	key := customerKey(s.apiKey, tenant, c.ExternalID)
	c.KeyHash = hashKey(key)
	if err := s.allowKey(ctx, c.KeyHash, tenant); err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	if err := s.save(ctx, c, secret); err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	link := QuickCreateURL(region, s.templateURL, tenant, map[string]string{
		"TenantId":          tenant,
		"ExternalId":        c.ExternalID,
		"PlatformAccountId": s.platformAcc,
		"PlatformApiUrl":    s.platformAPI,
		"PlatformApiKey":    key,
		"ProxySecret":       secret,
		"UpstreamBaseUrl":   upstream,
		"Provider":          provider,
		"CodeBucket":        s.codeBucket,
		"AllowGpuLaunch":    allowGPU,
	})
	writeJSON(w, http.StatusOK, map[string]any{"connection": c.public(), "connect_url": link, "stack_name": StackName(tenant), "left_behind": leftBehind})
}

// GET /v1/connect/status?tenant=dev
func (s *server) status(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c, secret, err := s.load(ctx, envOr(r.URL.Query().Get("tenant"), "dev"))
	if errors.Is(err, errNoConnection) {
		writeJSON(w, http.StatusOK, map[string]any{"connection": nil})
		return
	} else if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	cfn := cloudformation.NewFromConfig(s.customerConfig(c))
	out, err := cfn.DescribeStacks(ctx, &cloudformation.DescribeStacksInput{StackName: aws.String(StackName(c.Tenant))})
	if err != nil || len(out.Stacks) == 0 {
		// The role does not exist yet (stack still creating) or was never created.
		writeJSON(w, http.StatusOK, map[string]any{"connection": c.public(), "detail": "waiting for the stack in your AWS account"})
		return
	}
	st := out.Stacks[0]
	for _, o := range st.Outputs {
		if aws.ToString(o.OutputKey) == "ProxyBaseUrl" {
			c.ProxyBaseURL = aws.ToString(o.OutputValue)
		}
	}
	if c.ProxyBaseURL != "" && c.Status != "connected" {
		c.Status = "connected"
		_ = s.save(ctx, c, secret)
	}
	writeJSON(w, http.StatusOK, map[string]any{"connection": c.public(), "stack_status": st.StackStatus})
}

// connected loads a tenant's connection and checks the stack is ready.
func (s *server) connected(w http.ResponseWriter, ctx context.Context, tenant string) (Connection, bool) {
	c, _, err := s.load(ctx, tenant)
	if errors.Is(err, errNoConnection) {
		fail(w, http.StatusConflict, err.Error())
		return c, false
	} else if err != nil {
		slog.Warn("could not load the connection", "tenant", tenant, "err", err)
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return c, false
	}
	if c.Status != "connected" || c.ProxyBaseURL == "" {
		fail(w, http.StatusConflict, "your stack is not ready yet; check /v1/connect/status")
		return c, false
	}
	return c, true
}

// rolePolicyText gathers a function role's policy names and inline documents (read-only).
func rolePolicyText(ctx context.Context, iamc *iam.Client, roleArn string) string {
	name := roleArn[strings.LastIndex(roleArn, "/")+1:]
	var b strings.Builder
	if att, err := iamc.ListAttachedRolePolicies(ctx, &iam.ListAttachedRolePoliciesInput{RoleName: aws.String(name)}); err == nil {
		for _, p := range att.AttachedPolicies {
			b.WriteString(aws.ToString(p.PolicyName) + " ")
		}
	}
	if inl, err := iamc.ListRolePolicies(ctx, &iam.ListRolePoliciesInput{RoleName: aws.String(name)}); err == nil {
		for _, pn := range inl.PolicyNames {
			if doc, err := iamc.GetRolePolicy(ctx, &iam.GetRolePolicyInput{RoleName: aws.String(name), PolicyName: aws.String(pn)}); err == nil {
				b.WriteString(aws.ToString(doc.PolicyDocument) + " ") // URL-encoded JSON; enough for a text search
			}
		}
	}
	return strings.ReplaceAll(b.String(), "%3A", ":")
}

func envNames(cfg *lambdatypes.EnvironmentResponse) (names []string) {
	if cfg == nil {
		return nil
	}
	for k := range cfg.Variables {
		names = append(names, k)
	}
	return names
}

// GET /v1/discover?tenant=dev — reads names of settings only; values are never kept.
func (s *server) discover(w http.ResponseWriter, r *http.Request) {
	ctx, tenant := r.Context(), envOr(r.URL.Query().Get("tenant"), "dev")
	if !s.adminOnly(w, r, tenant) {
		return
	}
	c, ok := s.connected(w, ctx, tenant)
	if !ok {
		return
	}
	cfg := s.customerConfig(c)
	lc, iamc := lambda.NewFromConfig(cfg), iam.NewFromConfig(cfg)
	roleText := map[string]string{}
	var cands []Candidate
	for p := lambda.NewListFunctionsPaginator(lc, &lambda.ListFunctionsInput{}); p.HasMorePages(); {
		page, err := p.NextPage(ctx)
		if err != nil {
			slog.Warn("could not list Lambda functions", "tenant", tenant, "err", err)
			fail(w, http.StatusBadGateway, "could not list your Lambda functions; check that our stack is still in your AWS account, then try again")
			return
		}
		for _, f := range page.Functions {
			name := aws.ToString(f.FunctionName)
			if strings.HasPrefix(name, "aq-") {
				continue // our own proxy
			}
			role := aws.ToString(f.Role)
			if _, seen := roleText[role]; !seen {
				roleText[role] = rolePolicyText(ctx, iamc, role)
			}
			vars := map[string]string{}
			if f.Environment != nil {
				vars = f.Environment.Variables
			}
			cands = append(cands, Score(Clues{Name: name, Runtime: string(f.Runtime), EnvNames: envNames(f.Environment), RolePolicy: roleText[role]}, IsConnected(vars, c.ProxyBaseURL)))
		}
	}
	note := ""
	found, err := discoverECS(ctx, ecs.NewFromConfig(cfg), iamc, roleText, c.ProxyBaseURL)
	cands = append(cands, found...)
	if err != nil { // Lambda apps can still be connected
		slog.Warn("could not list ECS services", "tenant", c.Tenant, "err", err)
		note = "We could not list your ECS services. If you created our stack a while ago, update it to add the permission."
	}
	clusters, found, err := discoverEKS(ctx, eksIn(cfg, c.role()), c.Region, c.ProxyBaseURL)
	cands = append(cands, found...)
	if err != nil {
		slog.Warn("could not list EKS clusters", "tenant", c.Tenant, "err", err)
		clusters, note = nil, strings.TrimSpace(note+" We could not look for Kubernetes clusters. If you use Amazon EKS and created our stack a while ago, update it to add the permission.")
	}
	SortCandidates(cands)
	if cands == nil {
		cands = []Candidate{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"region": c.Region, "functions": cands, "clusters": clusters, "note": note})
}

// discoverECS scores every ECS service, up to a sensible number.
func discoverECS(ctx context.Context, api *ecs.Client, iamc *iam.Client, roleText map[string]string, proxyBase string) (out []Candidate, err error) {
	const most = 200
	for clusters := ecs.NewListClustersPaginator(api, &ecs.ListClustersInput{}); clusters.HasMorePages(); {
		page, err := clusters.NextPage(ctx)
		if err != nil {
			return out, err
		}
		for _, arn := range page.ClusterArns {
			cluster := arn[strings.LastIndex(arn, "/")+1:]
			for services := ecs.NewListServicesPaginator(api, &ecs.ListServicesInput{Cluster: &arn, MaxResults: aws.Int32(10)}); services.HasMorePages(); {
				names, err := services.NextPage(ctx)
				if err != nil {
					return out, err
				}
				if len(names.ServiceArns) == 0 {
					continue
				}
				found, err := api.DescribeServices(ctx, &ecs.DescribeServicesInput{Cluster: &arn, Services: names.ServiceArns})
				if err != nil {
					return out, err
				}
				for _, svc := range found.Services {
					if len(out) >= most {
						return out, nil
					}
					if svc.TaskDefinition == nil {
						continue // run by another deploy tool
					}
					task, err := api.DescribeTaskDefinition(ctx, &ecs.DescribeTaskDefinitionInput{TaskDefinition: svc.TaskDefinition})
					if err != nil {
						return out, err
					}
					clues := Clues{Name: ecsPrefix + cluster + "/" + aws.ToString(svc.ServiceName), Runtime: ecsRuntime}
					on := false
					for _, c := range task.TaskDefinition.ContainerDefinitions {
						clues.EnvNames = append(clues.EnvNames, settingNames(c)...)
						on = on || IsConnected(containerEnv(c), proxyBase)
					}
					if role := aws.ToString(task.TaskDefinition.TaskRoleArn); role != "" {
						if _, seen := roleText[role]; !seen {
							roleText[role] = rolePolicyText(ctx, iamc, role)
						}
						clues.RolePolicy = roleText[role]
					}
					out = append(out, Score(clues, on))
				}
			}
		}
	}
	return out, nil
}

// targetIn finds what an app id stands for in the customer's account.
func targetIn(cfg aws.Config, c Connection, id string) target {
	if app, ok := splitEKS(id); ok {
		return eksTarget{eksIn(cfg, c.role()), app}
	}
	if cluster, service, ok := splitECS(id); ok {
		return ecsTarget{api: ecs.NewFromConfig(cfg), cluster: cluster, service: service}
	}
	return lambdaTarget{api: lambda.NewFromConfig(cfg), name: id, every: time.Second}
}

// change applies connect or disconnect to each named app.
func (s *server) change(w http.ResponseWriter, r *http.Request, connect bool) {
	var req struct {
		Tenant    string   `json:"tenant"`
		Functions []string `json:"functions"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || len(req.Functions) == 0 || len(req.Functions) > 50 {
		fail(w, http.StatusBadRequest, "functions: 1 to 50 app names")
		return
	}
	ctx, tenant := r.Context(), envOr(req.Tenant, "dev")
	if !s.adminOnly(w, r, tenant) {
		return
	}
	c, ok := s.connected(w, ctx, tenant)
	if !ok {
		return
	}
	cfg := s.customerConfig(c)
	type result struct {
		Function string `json:"function"`
		OK       bool   `json:"ok"`
		Error    string `json:"error,omitempty"`
	}
	// Reconnecting keeps the app's own choice about version labels.
	auto := map[string]bool{}
	if known, err := s.apps(ctx, c.Tenant); err == nil {
		for _, a := range known {
			auto[a.Function] = a.AutoVersion
		}
	}
	var results []result
	for _, fn := range req.Functions {
		t := targetIn(cfg, c, fn)
		was, err := t.Read(ctx)
		if err == nil && was.Busy {
			err = refusal("a deploy is in progress; try again when it is done")
		}
		next := wanted(fn, was, c.ProxyBaseURL, connect)
		// Values are used here only and never stored or logged.
		if err == nil && !maps.Equal(next, was.Env) {
			err = t.Write(ctx, was, next)
		}
		if err != nil {
			_, why := explain(err)
			results = append(results, result{Function: fn, Error: why})
			continue
		}
		// Remember connected apps, so we notice when a deploy disconnects one.
		if connect {
			now := time.Now().UnixMilli()
			app := App{Function: fn, Status: AppOK, Version: was.Version, AutoVersion: auto[fn], CheckedMs: now, StatusSinceMs: now}
			_, err = s.saveApp(ctx, c.Tenant, app, "")
		} else {
			err = s.forgetApp(ctx, c.Tenant, fn)
		}
		if err != nil {
			slog.Error("app changed but not remembered; it will not be watched", "function", fn, "err", err)
		}
		results = append(results, result{Function: fn, OK: true})
		slog.Info("app setting changed", "tenant", c.Tenant, "function", fn, "connected", connect)
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}

func envOr(v, d string) string {
	if v == "" {
		return d
	}
	return v
}

func serve() {
	listen := env("ACCOUNT_LISTEN", "127.0.0.1:8088")
	kit.HealthcheckIfAsked(listen)
	ctx, stop := kit.StopContext()
	defer stop()
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
	region := env("AWS_REGION", "ap-south-1")
	awsCfg, err := config.LoadDefaultConfig(ctx, config.WithRegion(region))
	if err != nil {
		slog.Error("aws config", "err", err)
		os.Exit(1)
	}
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	s := &server{
		db: dynamodb.NewFromConfig(awsCfg, func(o *dynamodb.Options) {
			if endpoint != "" {
				o.BaseEndpoint = aws.String(endpoint)
				// DynamoDB Local accepts any credentials; the customer-role
				// calls below still use the real ones.
			}
		}),
		aws:         awsCfg,
		apiKey:      env("AQ_API_KEY", "dev-key"),
		platformAcc: env("PLATFORM_ACCOUNT_ID", ""),
		platformAPI: env("PLATFORM_API_URL", "http://127.0.0.1:8090"),
		templateURL: env("CUSTOMER_TEMPLATE_URL", "https://example.invalid/customer-stack.json"),
		upstream:    env("UPSTREAM_BASE_URL", "https://api-cdn.thehive.ai/api/v3"),
		notifyURL:   env("NOTIFY_URL", "http://127.0.0.1:8085"),
		limitURL:    env("LIMIT_URL", "http://127.0.0.1:8083"),
		optimiseURL: env("OPTIMISE_URL", "http://127.0.0.1:8087"),
		region:      region,
		codeBucket:  env("CUSTOMER_CODE_BUCKET", "example-invalid"),
		http:        &http.Client{Timeout: 5 * time.Second},
	}
	if pool := os.Getenv("USER_POOL_ID"); pool != "" {
		s.people = cognitoPeople{api: cognitoidentityprovider.NewFromConfig(awsCfg), pool: pool}
	}
	s.cloud = func(c Connection) gpuCloud { return ec2Cloud{ec2.NewFromConfig(s.customerConfig(c))} }
	s.limits = func(ctx context.Context, c Connection) (GPULimits, error) {
		return readGPULimits(ctx, s.customerConfig(c))
	}
	go s.watchGPUs(ctx, tenants.New(s.db, env("TENANTS", "dev")), time.Minute)
	go s.watchDrift(ctx, tenants.New(s.db, env("TENANTS", "dev")), 5*time.Minute)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("POST /v1/connect/start", s.authed(s.start))
	mux.HandleFunc("GET /v1/connect/status", s.authed(s.status))
	mux.HandleFunc("GET /v1/discover", s.authed(s.discover))
	mux.HandleFunc("GET /v1/connect/apps", s.authed(s.listApps))
	mux.HandleFunc("PUT /v1/connect/apps", s.authed(s.setAutoVersion))
	mux.HandleFunc("POST /v1/connect/apps", s.authed(func(w http.ResponseWriter, r *http.Request) { s.change(w, r, true) }))
	mux.HandleFunc("POST /v1/disconnect/apps", s.authed(func(w http.ResponseWriter, r *http.Request) { s.change(w, r, false) }))
	mux.HandleFunc("GET /v1/team", s.authed(s.listTeam))
	mux.HandleFunc("PUT /v1/team", s.authed(s.putMember))
	mux.HandleFunc("DELETE /v1/team", s.authed(s.deleteMember))
	mux.HandleFunc("POST /v1/signup", s.authed(s.signup))
	mux.HandleFunc("GET /v1/gpu", s.authed(s.getGPU))
	mux.HandleFunc("POST /v1/gpu/launch", s.authed(s.launchGPU))
	mux.HandleFunc("POST /v1/gpu/stop", s.authed(s.stopGPU))
	mux.HandleFunc("GET /v1/rollback", s.authed(s.rollbackChoices))
	mux.HandleFunc("POST /v1/rollback", s.authed(s.rollback))
	slog.Info("account service started", "listen", listen)
	if err := kit.Serve(ctx, listen, mux); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}
