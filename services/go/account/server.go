package main

// Account service: the Connect wizard's backend.
//
//   POST /v1/connect/start   account ID -> one-click CloudFormation link
//   GET  /v1/connect/status  has the customer's stack finished? (we try its role)
//   GET  /v1/discover        Lambda functions in their account, scored for AI clues
//   POST /v1/connect/apps    point the ticked apps' AI address at the proxy
//   POST /v1/disconnect/apps put their own address back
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
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials/stscreds"
	"github.com/aws/aws-sdk-go-v2/service/cloudformation"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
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
	CreatedMs    int64  `json:"created_ms"`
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
		if r.Header.Get("x-api-key") != s.apiKey {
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

// customerConfig borrows the role in the customer's account.
func (s *server) customerConfig(c Connection) aws.Config {
	cfg := s.aws.Copy()
	cfg.Region = c.Region
	arn := fmt.Sprintf("arn:aws:iam::%s:role/%s", c.AccountID, RoleName(c.Tenant))
	cfg.Credentials = aws.NewCredentialsCache(stscreds.NewAssumeRoleProvider(sts.NewFromConfig(s.aws), arn, func(o *stscreds.AssumeRoleOptions) {
		o.ExternalID = aws.String(c.ExternalID)
		o.RoleSessionName = "aq-platform"
		o.Duration = 15 * time.Minute
	}))
	return cfg
}

// --- handlers ---

// POST /v1/connect/start {tenant, account_id, region}
func (s *server) start(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tenant    string `json:"tenant"`
		AccountID string `json:"account_id"`
		Region    string `json:"region"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || !ValidAccountID(req.AccountID) {
		fail(w, http.StatusBadRequest, "account_id must be the 12-digit AWS account ID")
		return
	}
	tenant := envOr(req.Tenant, "dev")
	region := envOr(req.Region, "ap-south-1")
	c := Connection{Tenant: tenant, AccountID: req.AccountID, Region: region, ExternalID: uuid.NewString(), Status: "waiting", CreatedMs: time.Now().UnixMilli()}
	secret := randomHex(16)
	if err := s.save(r.Context(), c, secret); err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	link := QuickCreateURL(region, s.templateURL, tenant, map[string]string{
		"TenantId":          tenant,
		"ExternalId":        c.ExternalID,
		"PlatformAccountId": s.platformAcc,
		"PlatformApiUrl":    s.platformAPI,
		"PlatformApiKey":    s.apiKey,
		"ProxySecret":       secret,
		"UpstreamBaseUrl":   s.upstream,
	})
	writeJSON(w, http.StatusOK, map[string]any{"connection": c, "connect_url": link, "stack_name": StackName(tenant)})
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
		writeJSON(w, http.StatusOK, map[string]any{"connection": c, "detail": "waiting for the stack in your AWS account"})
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
	writeJSON(w, http.StatusOK, map[string]any{"connection": c, "stack_status": st.StackStatus})
}

// connected loads a tenant's connection and checks the stack is ready.
func (s *server) connected(w http.ResponseWriter, ctx context.Context, tenant string) (Connection, bool) {
	c, _, err := s.load(ctx, tenant)
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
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
	ctx := r.Context()
	c, ok := s.connected(w, ctx, envOr(r.URL.Query().Get("tenant"), "dev"))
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
			fail(w, http.StatusBadGateway, "could not list Lambda functions: "+err.Error())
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
	SortCandidates(cands)
	if cands == nil {
		cands = []Candidate{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"region": c.Region, "functions": cands})
}

// change applies connect or disconnect to each named function.
func (s *server) change(w http.ResponseWriter, r *http.Request, connect bool) {
	var req struct {
		Tenant    string   `json:"tenant"`
		Functions []string `json:"functions"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || len(req.Functions) == 0 || len(req.Functions) > 50 {
		fail(w, http.StatusBadRequest, "functions: 1 to 50 function names")
		return
	}
	ctx := r.Context()
	c, ok := s.connected(w, ctx, envOr(req.Tenant, "dev"))
	if !ok {
		return
	}
	lc := lambda.NewFromConfig(s.customerConfig(c))
	type result struct {
		Function string `json:"function"`
		OK       bool   `json:"ok"`
		BaseURL  string `json:"base_url,omitempty"`
		Error    string `json:"error,omitempty"`
	}
	var results []result
	for _, fn := range req.Functions {
		got, err := lc.GetFunctionConfiguration(ctx, &lambda.GetFunctionConfigurationInput{FunctionName: aws.String(fn)})
		if err != nil {
			results = append(results, result{Function: fn, Error: err.Error()})
			continue
		}
		vars := map[string]string{}
		if got.Environment != nil && got.Environment.Variables != nil {
			vars = got.Environment.Variables
		}
		next := DisconnectEnv(vars)
		if connect {
			next = ConnectEnv(vars, c.ProxyBaseURL, fn, CodeVersion(aws.ToString(got.CodeSha256)))
		}
		// Lambda replaces the whole set of settings, so we send them all back
		// unchanged except ours. Values are used here only and never stored or logged.
		_, err = lc.UpdateFunctionConfiguration(ctx, &lambda.UpdateFunctionConfigurationInput{
			FunctionName: aws.String(fn),
			Environment:  &lambdatypes.Environment{Variables: next},
		})
		if err != nil {
			results = append(results, result{Function: fn, Error: err.Error()})
			continue
		}
		results = append(results, result{Function: fn, OK: true, BaseURL: next[BaseURLVar]})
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
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, nil)))
	ctx := context.Background()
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
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) })
	mux.HandleFunc("POST /v1/connect/start", s.authed(s.start))
	mux.HandleFunc("GET /v1/connect/status", s.authed(s.status))
	mux.HandleFunc("GET /v1/discover", s.authed(s.discover))
	mux.HandleFunc("POST /v1/connect/apps", s.authed(func(w http.ResponseWriter, r *http.Request) { s.change(w, r, true) }))
	mux.HandleFunc("POST /v1/disconnect/apps", s.authed(func(w http.ResponseWriter, r *http.Request) { s.change(w, r, false) }))
	listen := env("ACCOUNT_LISTEN", "127.0.0.1:8088")
	slog.Info("account service started", "listen", listen)
	if err := http.ListenAndServe(listen, mux); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
}
