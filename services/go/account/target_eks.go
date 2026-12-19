package main

// Apps on Kubernetes (Amazon EKS). We look and never change: the owner adds one
// line to their own Deployment, and we check that it is there.
//
// Two doors have to be open. Our role may list clusters (the customer's stack
// gives that), and each cluster must let our role in (an EKS access entry with
// Amazon's view-only policy, which cannot read Secrets).

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/eks"
	"github.com/aws/aws-sdk-go-v2/service/eks/types"
	"github.com/aws/aws-sdk-go-v2/service/sts"
	"github.com/aws/smithy-go"
	smithyhttp "github.com/aws/smithy-go/transport/http"
)

const (
	eksPrefix  = "eks:"
	eksRuntime = "eks"
	viewPolicy = "arn:aws:eks::aws:cluster-access-policy/AmazonEKSViewPolicy"

	mostClusters  = 20
	mostWorkloads = 500 // in one cluster
)

// The kinds that run apps, and where Kubernetes lists them.
var workloadPaths = []struct{ kind, api string }{
	{"deployment", "/apis/apps/v1"}, {"statefulset", "/apis/apps/v1"}, {"cronjob", "/apis/batch/v1"},
}

// eksApp is one workload: eks:<cluster>/<namespace>/<kind>/<name>.
type eksApp struct{ cluster, namespace, kind, name string }

func (a eksApp) id() string {
	return eksPrefix + a.cluster + "/" + a.namespace + "/" + a.kind + "/" + a.name
}

func splitEKS(id string) (eksApp, bool) {
	rest, ok := strings.CutPrefix(id, eksPrefix)
	p := strings.Split(rest, "/")
	if !ok || len(p) != 4 || slices.Contains(p, "") {
		return eksApp{}, false
	}
	return eksApp{p[0], p[1], p[2], p[3]}, true
}

// --- what Kubernetes tells us ---

// kubeEnv is one setting of a container. Its value is dropped while reading,
// except for the AI address, which shows whether the app uses our proxy.
type kubeEnv struct{ Name, Value string }

func (e *kubeEnv) UnmarshalJSON(b []byte) error {
	var v struct {
		Name  string `json:"name"`
		Value string `json:"value"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	if e.Name = v.Name; v.Name == BaseURLVar {
		e.Value = v.Value
	}
	return nil
}

type kubeContainer struct {
	Image   string    `json:"image"`
	Env     []kubeEnv `json:"env"`
	EnvFrom []struct {
		ConfigMapRef *struct {
			Name string `json:"name"`
		} `json:"configMapRef"`
		SecretRef *struct {
			Name string `json:"name"`
		} `json:"secretRef"`
	} `json:"envFrom"`
}

type podTemplate struct {
	Spec struct {
		Containers []kubeContainer `json:"containers"`
	} `json:"spec"`
}

type workload struct {
	Metadata struct {
		Name       string `json:"name"`
		Namespace  string `json:"namespace"`
		Generation int64  `json:"generation"`
	} `json:"metadata"`
	Spec struct {
		Replicas    *int32      `json:"replicas"`
		Template    podTemplate `json:"template"`
		JobTemplate struct {
			Spec struct {
				Template podTemplate `json:"template"`
			} `json:"spec"`
		} `json:"jobTemplate"` // of a CronJob
	} `json:"spec"`
	Status struct {
		ObservedGeneration int64 `json:"observedGeneration"`
		UpdatedReplicas    int32 `json:"updatedReplicas"`
	} `json:"status"`
}

func (w workload) containers() []kubeContainer {
	if c := w.Spec.Template.Spec.Containers; len(c) > 0 {
		return c
	}
	return w.Spec.JobTemplate.Spec.Template.Spec.Containers
}

// main is the container that calls AI models; if none shows it, the first.
func (w workload) main() (kubeContainer, bool) {
	cs := w.containers()
	for _, c := range cs {
		if slices.ContainsFunc(c.Env, func(e kubeEnv) bool { return slices.Contains(aiKeyNames, strings.ToUpper(e.Name)) }) {
			return c, true
		}
	}
	if len(cs) == 0 {
		return kubeContainer{}, false
	}
	return cs[0], true
}

func (c kubeContainer) address() map[string]string {
	env := map[string]string{}
	for _, e := range c.Env {
		if e.Name == BaseURLVar {
			env[BaseURLVar] = e.Value
		}
	}
	return env
}

// busy: the new settings are not on every copy yet. A CronJob has no copies.
func (w workload) busy(kind string) bool {
	if kind == "cronjob" {
		return false
	}
	want := int32(1)
	if w.Spec.Replicas != nil {
		want = *w.Spec.Replicas
	}
	return w.Status.ObservedGeneration < w.Metadata.Generation || w.Status.UpdatedReplicas < want
}

// candidate scores a workload like any other app.
func (w workload) candidate(cluster, kind, proxyBase string) Candidate {
	a := eksApp{cluster, w.Metadata.Namespace, kind, w.Metadata.Name}
	clues := Clues{Name: a.id(), Runtime: eksRuntime}
	hidden := false
	for _, c := range w.containers() {
		for _, e := range c.Env {
			clues.EnvNames = append(clues.EnvNames, e.Name)
		}
		hidden = hidden || len(c.EnvFrom) > 0
	}
	main, _ := w.main()
	out := Score(clues, goesThroughProxy(main.address(), proxyBase))
	if hidden && !out.Recommended {
		out.Clues = append(out.Clues, "some settings come from a ConfigMap or Secret, which we do not read")
	}
	out.Cluster, out.Manual = cluster, true
	out.Setting, out.Value = BaseURLVar, ProxyURLFor(proxyBase, Label(a.id()), ImageVersion(main.Image))
	return out
}

// --- talking to one cluster ---

// kubeRefused: the cluster does not let us in (401), or not see this (403).
type kubeRefused int

func (k kubeRefused) Error() string {
	return fmt.Sprintf("the cluster refused us (HTTP %d)", int(k))
}

type kube struct {
	base  string
	token string
	http  *http.Client
}

func (k kube) get(ctx context.Context, path string, into any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, k.base+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+k.token)
	resp, err := k.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
		return json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(into)
	case http.StatusUnauthorized, http.StatusForbidden:
		return kubeRefused(resp.StatusCode)
	case http.StatusNotFound:
		return errGone
	}
	return fmt.Errorf("the cluster answered HTTP %d", resp.StatusCode)
}

// list reads every workload of one kind, in one namespace or ("") all of them.
func (k kube) list(ctx context.Context, api, kind, namespace string) (out []workload, err error) {
	path := api
	if namespace != "" {
		path += "/namespaces/" + url.PathEscape(namespace)
	}
	for next := ""; len(out) < mostWorkloads; {
		var page struct {
			Metadata struct {
				Continue string `json:"continue"`
			} `json:"metadata"`
			Items []workload `json:"items"`
		}
		if err := k.get(ctx, path+"/"+kind+"s?limit=250&continue="+url.QueryEscape(next), &page); err != nil {
			return nil, err
		}
		out = append(out, page.Items...)
		if next = page.Metadata.Continue; next == "" {
			break
		}
	}
	return out, nil
}

// eksAPI is the part of EKS we use (tests put a stand-in here).
type eksAPI interface {
	ListClusters(context.Context, *eks.ListClustersInput, ...func(*eks.Options)) (*eks.ListClustersOutput, error)
	DescribeCluster(context.Context, *eks.DescribeClusterInput, ...func(*eks.Options)) (*eks.DescribeClusterOutput, error)
	ListAssociatedAccessPolicies(context.Context, *eks.ListAssociatedAccessPoliciesInput, ...func(*eks.Options)) (*eks.ListAssociatedAccessPoliciesOutput, error)
}

type eksAccess struct {
	api   eksAPI
	role  string // ours, in the customer's account
	token func(ctx context.Context, cluster string) (string, error)
}

func eksIn(cfg aws.Config, role string) eksAccess {
	return eksAccess{api: eks.NewFromConfig(cfg), role: role, token: func(ctx context.Context, cluster string) (string, error) {
		return clusterToken(ctx, sts.NewPresignClient(sts.NewFromConfig(cfg)), cluster)
	}}
}

// clusterToken proves to a cluster who we are, as `aws eks get-token` does: a
// signed "who am I" request that the cluster sends to AWS itself. It works for
// this cluster only, and not for long.
func clusterToken(ctx context.Context, p *sts.PresignClient, cluster string) (string, error) {
	signed, err := p.PresignGetCallerIdentity(ctx, &sts.GetCallerIdentityInput{}, func(o *sts.PresignOptions) {
		o.ClientOptions = append(o.ClientOptions, sts.WithAPIOptions(
			smithyhttp.SetHeaderValue("x-k8s-aws-id", cluster), smithyhttp.SetHeaderValue("X-Amz-Expires", "60")))
	})
	if err != nil {
		return "", err
	}
	return "k8s-aws-v1." + base64.RawURLEncoding.EncodeToString([]byte(signed.URL)), nil
}

// Cluster is one EKS cluster as shown on the Connect page.
type Cluster struct {
	Name string `json:"name"`
	// open | closed (does not let us in) | old_access | private | not_ready | unreachable
	Status string   `json:"status"`
	Steps  []string `json:"steps,omitempty"` // commands that let us look
}

var errPrivate = errors.New("the cluster has no public address")

// open signs in to a cluster.
func (e eksAccess) open(ctx context.Context, c *types.Cluster) (kube, error) {
	if v := c.ResourcesVpcConfig; v != nil && !v.EndpointPublicAccess {
		return kube{}, errPrivate
	}
	if c.CertificateAuthority == nil || c.Endpoint == nil {
		return kube{}, errors.New("the cluster is not ready")
	}
	ca, err := base64.StdEncoding.DecodeString(aws.ToString(c.CertificateAuthority.Data))
	roots := x509.NewCertPool()
	if err != nil || !roots.AppendCertsFromPEM(ca) {
		return kube{}, errors.New("the cluster's certificate could not be read")
	}
	token, err := e.token(ctx, aws.ToString(c.Name))
	if err != nil {
		return kube{}, err
	}
	return kube{base: strings.TrimRight(*c.Endpoint, "/"), token: token, http: &http.Client{
		Timeout:   8 * time.Second,
		Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12}, DisableKeepAlives: true},
		// Our token is for this address only.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

// namespaces are the ones the customer limited us to; none means all.
func (e eksAccess) namespaces(ctx context.Context, cluster string) (out []string) {
	got, err := e.api.ListAssociatedAccessPolicies(ctx, &eks.ListAssociatedAccessPoliciesInput{ClusterName: &cluster, PrincipalArn: &e.role})
	if err != nil {
		return nil
	}
	for _, p := range got.AssociatedAccessPolicies {
		if p.AccessScope == nil || p.AccessScope.Type != types.AccessScopeTypeNamespace {
			continue
		}
		for _, ns := range p.AccessScope.Namespaces {
			if !strings.Contains(ns, "*") && !slices.Contains(out, ns) {
				out = append(out, ns)
			}
		}
	}
	return out
}

// look reads one cluster: its state for the page, and its apps.
func (e eksAccess) look(ctx context.Context, name, region, proxyBase string) (Cluster, []Candidate) {
	got, err := e.api.DescribeCluster(ctx, &eks.DescribeClusterInput{Name: &name})
	if err != nil {
		slog.Warn("could not describe EKS cluster", "cluster", name, "err", err)
		return Cluster{Name: name, Status: "unreachable"}, nil
	}
	c := got.Cluster
	if c.Status != types.ClusterStatusActive && c.Status != types.ClusterStatusUpdating {
		return Cluster{Name: name, Status: "not_ready"}, nil
	}
	k, err := e.open(ctx, c)
	var found []Candidate
	if err == nil {
		found, err = e.read(ctx, k, name, proxyBase)
	}
	var refused kubeRefused
	switch {
	case err == nil:
		return Cluster{Name: name, Status: "open"}, found
	case errors.Is(err, errPrivate):
		return Cluster{Name: name, Status: "private"}, nil
	case errors.As(err, &refused) && c.AccessConfig != nil && c.AccessConfig.AuthenticationMode == types.AuthenticationModeConfigMap:
		return Cluster{Name: name, Status: "old_access"}, nil
	case errors.As(err, &refused):
		return Cluster{Name: name, Status: "closed", Steps: letUsLook(name, region, e.role)}, nil
	}
	slog.Warn("could not read EKS cluster", "cluster", name, "err", err)
	return Cluster{Name: name, Status: "unreachable"}, nil
}

func (e eksAccess) read(ctx context.Context, k kube, cluster, proxyBase string) ([]Candidate, error) {
	in := []string{""}
	for i := 0; ; i++ {
		out, err := k.candidates(ctx, in, cluster, proxyBase)
		var refused kubeRefused
		if i == 0 && errors.As(err, &refused) && refused == http.StatusForbidden {
			// Perhaps we may see some namespaces only.
			if in = e.namespaces(ctx, cluster); len(in) > 0 {
				continue
			}
		}
		return out, err
	}
}

func (k kube) candidates(ctx context.Context, namespaces []string, cluster, proxyBase string) (out []Candidate, err error) {
	for _, ns := range namespaces {
		for _, p := range workloadPaths {
			list, err := k.list(ctx, p.api, p.kind, ns)
			if err != nil {
				return nil, err
			}
			for _, w := range list {
				if len(out) >= mostWorkloads {
					return out, nil
				}
				if !strings.HasPrefix(w.Metadata.Namespace, "kube-") { // Kubernetes' own
					out = append(out, w.candidate(cluster, p.kind, proxyBase))
				}
			}
		}
	}
	return out, nil
}

// letUsLook are the commands that let our role see one cluster, and only see.
func letUsLook(cluster, region, role string) []string {
	who := " --cluster-name " + cluster + " --principal-arn " + role + " --region " + region
	return []string{
		"aws eks create-access-entry" + who,
		"aws eks associate-access-policy" + who + " --policy-arn " + viewPolicy + " --access-scope type=cluster",
	}
}

// discoverEKS looks at every cluster, all at once: one that does not answer
// must not hold up the others.
func discoverEKS(ctx context.Context, e eksAccess, region, proxyBase string) ([]Cluster, []Candidate, error) {
	var names []string
	for p := eks.NewListClustersPaginator(e.api, &eks.ListClustersInput{}); p.HasMorePages() && len(names) < mostClusters; {
		page, err := p.NextPage(ctx)
		if err != nil {
			return nil, nil, err
		}
		names = append(names, page.Clusters...)
	}
	names = names[:min(len(names), mostClusters)]
	clusters, apps := make([]Cluster, len(names)), make([][]Candidate, len(names))
	var wg sync.WaitGroup
	for i, n := range names {
		wg.Go(func() { clusters[i], apps[i] = e.look(ctx, n, region, proxyBase) })
	}
	wg.Wait()
	return clusters, slices.Concat(apps...), nil
}

// --- one app ---

type eksTarget struct {
	eksAccess
	app eksApp
}

const addTheLine = "we do not change apps on Kubernetes. Add the line to your " // + kind

func (t eksTarget) Read(ctx context.Context) (Running, error) {
	i := slices.IndexFunc(workloadPaths, func(p struct{ kind, api string }) bool { return p.kind == t.app.kind })
	if i < 0 {
		return Running{}, errGone
	}
	got, err := t.api.DescribeCluster(ctx, &eks.DescribeClusterInput{Name: &t.app.cluster})
	var api smithy.APIError
	if errors.As(err, &api) && api.ErrorCode() == "ResourceNotFoundException" {
		return Running{}, errGone
	} else if err != nil {
		return Running{}, err
	}
	k, err := t.open(ctx, got.Cluster)
	if err != nil {
		return Running{}, err
	}
	var w workload
	err = k.get(ctx, workloadPaths[i].api+"/namespaces/"+url.PathEscape(t.app.namespace)+"/"+t.app.kind+"s/"+url.PathEscape(t.app.name), &w)
	if err != nil {
		return Running{}, err
	}
	main, ok := w.main()
	if !ok {
		return Running{}, refusal("this app has no container")
	}
	return Running{Env: main.address(), Version: ImageVersion(main.Image), Busy: w.busy(t.app.kind)}, nil
}

func (t eksTarget) Write(_ context.Context, _ Running, env map[string]string) error {
	if _, connect := env[ConnectedVar]; connect {
		return refusal(addTheLine + t.app.kind + " first, then check again.")
	}
	return refusal("remove the " + BaseURLVar + " line from your " + t.app.kind + " first, then disconnect it here.")
}

// Others: going back is for the owner's own tools, as we change nothing.
func (t eksTarget) Others(context.Context, Running, string) ([]Release, error) { return nil, nil }

func (t eksTarget) GoBack(context.Context, Running, string) error {
	return refusal("we do not change apps on Kubernetes; go back with the tool you deploy with")
}
