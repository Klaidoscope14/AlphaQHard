package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/eks"
	"github.com/aws/aws-sdk-go-v2/service/eks/types"
	"github.com/aws/aws-sdk-go-v2/service/sts"
)

const testBase = "https://proxy.test/s/abc"

// --- a stand-in for a cluster and for EKS ---

type fakeCluster struct {
	allow  func(path string) int // HTTP status to answer with
	lists  map[string]string     // path -> items, as JSON
	asked  []string
	method []string
}

func (f *fakeCluster) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.asked, f.method = append(f.asked, r.URL.Path), append(f.method, r.Method)
	if r.Header.Get("Authorization") != "Bearer token-for-shop" {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if code := f.allow(r.URL.Path); code != http.StatusOK {
		w.WriteHeader(code)
		return
	}
	body, ok := f.lists[r.URL.Path]
	if !ok && strings.Count(r.URL.Path, "/") > 6 { // one workload
		w.WriteHeader(http.StatusNotFound)
		return
	}
	if strings.HasPrefix(body, "[") || !ok {
		body = `{"metadata":{},"items":` + envOr(body, "[]") + `}`
	}
	_, _ = w.Write([]byte(body))
}

type fakeEKS struct {
	cluster types.Cluster
	scoped  []string
}

func (f fakeEKS) ListClusters(context.Context, *eks.ListClustersInput, ...func(*eks.Options)) (*eks.ListClustersOutput, error) {
	return &eks.ListClustersOutput{Clusters: []string{"shop"}}, nil
}
func (f fakeEKS) DescribeCluster(context.Context, *eks.DescribeClusterInput, ...func(*eks.Options)) (*eks.DescribeClusterOutput, error) {
	return &eks.DescribeClusterOutput{Cluster: &f.cluster}, nil
}
func (f fakeEKS) ListAssociatedAccessPolicies(context.Context, *eks.ListAssociatedAccessPoliciesInput, ...func(*eks.Options)) (*eks.ListAssociatedAccessPoliciesOutput, error) {
	if f.scoped == nil {
		return &eks.ListAssociatedAccessPoliciesOutput{}, nil
	}
	return &eks.ListAssociatedAccessPoliciesOutput{AssociatedAccessPolicies: []types.AssociatedAccessPolicy{
		{AccessScope: &types.AccessScope{Type: types.AccessScopeTypeNamespace, Namespaces: f.scoped}},
	}}, nil
}

func open(string) int { return http.StatusOK }

func kubernetes(t *testing.T, f *fakeCluster) (eksAccess, *fakeEKS) {
	srv := httptest.NewTLSServer(f)
	t.Cleanup(srv.Close)
	ca := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw})
	api := &fakeEKS{cluster: types.Cluster{
		Name: aws.String("shop"), Status: types.ClusterStatusActive, Endpoint: &srv.URL,
		CertificateAuthority: &types.Certificate{Data: aws.String(base64.StdEncoding.EncodeToString(ca))},
		ResourcesVpcConfig:   &types.VpcConfigResponse{EndpointPublicAccess: true},
		AccessConfig:         &types.AccessConfigResponse{AuthenticationMode: types.AuthenticationModeApi},
	}}
	return eksAccess{api: api, role: "arn:aws:iam::111111111111:role/aq-connector-dev",
		token: func(_ context.Context, c string) (string, error) { return "token-for-" + c, nil }}, api
}

const (
	bot = `{"metadata":{"name":"support-bot","namespace":"live","generation":2},
		"spec":{"replicas":2,"template":{"spec":{"containers":[
			{"image":"envoy:1.30","env":[]},
			{"image":"repo/support-bot:v7","env":[{"name":"HIVE_API_KEY","value":"do-not-keep"}ADDRESS]}]}}},
		"status":{"observedGeneration":2,"updatedReplicas":2}}`
	web = `{"metadata":{"name":"web","namespace":"live"},"spec":{"template":{"spec":{"containers":[{"image":"web:1","envFrom":[{"secretRef":{"name":"s"}}]}]}}}}`
	dns = `{"metadata":{"name":"coredns","namespace":"kube-system"},"spec":{"template":{"spec":{"containers":[{"image":"dns:1"}]}}}}`
	job = `{"metadata":{"name":"nightly-summary","namespace":"test"},"spec":{"jobTemplate":{"spec":{"template":{"spec":{"containers":[{"image":"job@sha256:0123456789abcdef","env":[{"name":"OPENAI_API_KEY","valueFrom":{"secretKeyRef":{"name":"k"}}}]}]}}}}}}`
)

func withAddress(v string) string {
	if v != "" {
		v = `,{"name":"OPENAI_BASE_URL","value":"` + v + `"}`
	}
	return strings.Replace(bot, "ADDRESS", v, 1)
}

func TestFindsAppsOnKubernetes(t *testing.T) {
	f := &fakeCluster{allow: open, lists: map[string]string{
		"/apis/apps/v1/deployments": "[" + withAddress("") + "," + web + "," + dns + "]",
		"/apis/batch/v1/cronjobs":   "[" + job + "]",
	}}
	e, _ := kubernetes(t, f)
	clusters, apps, err := discoverEKS(ctx, e, "ap-south-1", testBase)
	if err != nil || len(clusters) != 1 || clusters[0].Status != "open" {
		t.Fatalf("clusters %+v, %v", clusters, err)
	}
	SortCandidates(apps)
	var names []string
	for _, a := range apps {
		names = append(names, a.Name)
	}
	if want := []string{"eks:shop/live/deployment/support-bot", "eks:shop/test/cronjob/nightly-summary", "eks:shop/live/deployment/web"}; !slices.Equal(names, want) {
		t.Fatalf("found %v", names)
	}
	b := apps[0]
	if !b.Recommended || !b.Manual || b.Connected || b.Title != "support-bot.live" || b.Value != testBase+"/a/support-bot.live/v7/v1" {
		t.Errorf("support-bot: %+v", b)
	}
	if apps[1].Value != testBase+"/a/nightly-summary.test/img-0123456/v1" || !apps[1].Recommended {
		t.Errorf("cron job: %+v", apps[1])
	}
	if apps[2].Recommended || !strings.Contains(strings.Join(apps[2].Clues, " "), "which we do not read") {
		t.Errorf("web: %+v", apps[2])
	}
	if slices.ContainsFunc(f.method, func(m string) bool { return m != http.MethodGet }) {
		t.Errorf("we must only look: %v", f.method)
	}
}

func TestKeyValuesAreDropped(t *testing.T) {
	var w workload
	if err := json.Unmarshal([]byte(withAddress("https://x.test")), &w); err != nil {
		t.Fatal(err)
	}
	for _, e := range w.containers()[1].Env {
		if (e.Value != "") != (e.Name == BaseURLVar) {
			t.Errorf("kept %+v", e)
		}
	}
}

func TestClusterStates(t *testing.T) {
	refuse := func(code int) func(string) int { return func(string) int { return code } }
	for name, c := range map[string]struct {
		allow  func(string) int
		change func(*types.Cluster)
		want   string
		steps  int
	}{
		"does not know us":     {refuse(401), nil, "closed", 2},
		"knows us, shows none": {refuse(403), nil, "closed", 2},
		"old way of access":    {refuse(401), func(c *types.Cluster) { c.AccessConfig.AuthenticationMode = types.AuthenticationModeConfigMap }, "old_access", 0},
		"private":              {open, func(c *types.Cluster) { c.ResourcesVpcConfig.EndpointPublicAccess = false }, "private", 0},
		"being created":        {open, func(c *types.Cluster) { c.Status = types.ClusterStatusCreating }, "not_ready", 0},
		"fails":                {refuse(500), nil, "unreachable", 0},
		"another certificate":  {open, func(c *types.Cluster) { c.CertificateAuthority.Data = aws.String("eA==") }, "unreachable", 0},
		"sends us somewhere":   {refuse(302), nil, "unreachable", 0},
		"open, nothing in it":  {open, nil, "open", 0},
	} {
		f := &fakeCluster{allow: c.allow}
		e, api := kubernetes(t, f)
		if c.change != nil {
			c.change(&api.cluster)
		}
		got, apps := e.look(ctx, "shop", "ap-south-1", testBase)
		if got.Status != c.want || len(got.Steps) != c.steps || len(apps) != 0 {
			t.Errorf("%s: %+v, %d apps", name, got, len(apps))
		}
		if c.want == "private" && len(f.asked) > 0 {
			t.Errorf("asked a private cluster")
		}
		for _, s := range got.Steps {
			if !strings.Contains(s, "--cluster-name shop --principal-arn "+e.role+" --region ap-south-1") {
				t.Errorf("step %q", s)
			}
		}
	}
}

func TestSomeNamespacesOnly(t *testing.T) {
	f := &fakeCluster{
		allow: func(p string) int {
			if strings.Contains(p, "/namespaces/live/") {
				return http.StatusOK
			}
			return http.StatusForbidden
		},
		lists: map[string]string{"/apis/apps/v1/namespaces/live/deployments": "[" + withAddress("") + "]"},
	}
	e, api := kubernetes(t, f)
	api.scoped = []string{"live", "team-*"}
	got, apps := e.look(ctx, "shop", "ap-south-1", testBase)
	if got.Status != "open" || len(apps) != 1 {
		t.Fatalf("%+v, %d apps, asked %v", got, len(apps), f.asked)
	}
}

func TestOwnerAddsTheLine(t *testing.T) {
	const id, path = "eks:shop/live/deployment/support-bot", "/apis/apps/v1/namespaces/live/deployments/support-bot"
	f := &fakeCluster{allow: open, lists: map[string]string{path: withAddress("https://own.test/v1")}}
	e, _ := kubernetes(t, f)
	app, _ := splitEKS(id)
	target := eksTarget{e, app}
	// What change() does with an app.
	try := func(connect bool) error {
		was, err := target.Read(ctx)
		if err != nil {
			return err
		}
		next := wanted(id, was, testBase, connect)
		if len(next) == len(was.Env) && next[BaseURLVar] == was.Env[BaseURLVar] {
			return nil
		}
		return target.Write(ctx, was, next)
	}
	if err := try(true); err == nil || !strings.Contains(err.Error(), "Add the line to your deployment first") {
		t.Errorf("before the line is there: %v", err)
	}
	if err := try(false); err != nil {
		t.Errorf("not through us, so it can go: %v", err)
	}
	f.lists[path] = withAddress(testBase + "/a/support-bot.live/v7/v1")
	if err := try(true); err != nil {
		t.Errorf("with the line: %v", err)
	}
	if err := try(false); err == nil || !strings.Contains(err.Error(), "remove the OPENAI_BASE_URL line") {
		t.Errorf("still through us: %v", err)
	}
	was, _ := target.Read(ctx)
	if s := CheckDrift(was.Env, testBase, Label(id), was.Version); s != AppOK || was.Busy || was.Version != "v7" {
		t.Errorf("watched as %s, %+v", s, was)
	}
	f.lists[path] = strings.Replace(withAddress(""), `"updatedReplicas":2`, `"updatedReplicas":1`, 1)
	if was, _ = target.Read(ctx); !was.Busy {
		t.Error("a rollout is in progress")
	}
	if s := CheckDrift(was.Env, testBase, Label(id), was.Version); s != AppDisconnected {
		t.Errorf("after a deploy without the line: %s", s)
	}
	delete(f.lists, path)
	if _, err := target.Read(ctx); !errors.Is(err, errGone) {
		t.Errorf("deleted: %v", err)
	}
}

func TestEKSIds(t *testing.T) {
	a := eksApp{"shop", "live", "deployment", "bot"}
	if got, ok := splitEKS(a.id()); !ok || got != a {
		t.Errorf("%+v", got)
	}
	for _, bad := range []string{"eks:shop/live/bot", "eks:shop//deployment/bot", "ecs:shop/bot", "bot"} {
		if _, ok := splitEKS(bad); ok {
			t.Errorf("%q should not be an EKS app", bad)
		}
	}
	if Label("eks:shop/live/deployment/bot") == Label("eks:shop/test/deployment/bot") {
		t.Error("the same app in two namespaces must not share a budget")
	}
}

// The token is a signed request for one cluster that stops working soon.
func TestClusterToken(t *testing.T) {
	cfg := aws.Config{Region: "ap-south-1", Credentials: credentials.NewStaticCredentialsProvider("AKIDEXAMPLE", "secret", "session")}
	tok, err := clusterToken(ctx, sts.NewPresignClient(sts.NewFromConfig(cfg)), "shop")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(tok, "k8s-aws-v1."))
	if err != nil || !strings.HasPrefix(tok, "k8s-aws-v1.") {
		t.Fatalf("token %q: %v", tok, err)
	}
	u, err := url.Parse(string(raw))
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if u.Host != "sts.ap-south-1.amazonaws.com" || q.Get("Action") != "GetCallerIdentity" || q.Get("X-Amz-Expires") != "60" ||
		!strings.Contains(q.Get("X-Amz-SignedHeaders"), "x-k8s-aws-id") || q.Get("X-Amz-Security-Token") == "" {
		t.Errorf("signed request %s", u)
	}
}
