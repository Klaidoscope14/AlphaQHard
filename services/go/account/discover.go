package main

// Pure logic for the Connect wizard: scoring apps for AI clues,
// changing their AI address setting, and building the CloudFormation link.
// No AWS calls here, so it is easy to test.

import (
	"encoding/base64"
	"encoding/hex"
	"net/url"
	"regexp"
	"sort"
	"strings"
)

const (
	// The setting OpenAI-compatible SDKs read for their base URL (Python, Node, Java).
	BaseURLVar = "OPENAI_BASE_URL"
	// Where we keep the app's own value so "Disconnect" can put it back.
	OriginalVar = "AQ_ORIGINAL_OPENAI_BASE_URL"
	// Marks that we connected this app (value: the proxy base URL).
	ConnectedVar = "AQ_CONNECTED"
	// Stands for "the app had no base URL of its own".
	unsetMarker = "<unset>"
)

// Setting names that show an app calls an AI provider. Only names are read, never values.
var aiKeyNames = []string{"HIVE_API_KEY", "OPENAI_API_KEY", BaseURLVar}

// Providers whose own libraries ignore OPENAI_BASE_URL. Connecting such an app
// would look fine, but its calls would go past the proxy.
var otherKeyNames = []string{"ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "MISTRAL_API_KEY"}

var aiNameWords = regexp.MustCompile(`(?i)(^|[-_.])(ai|agent|agents|chat|bot|llm|gpt|assistant|copilot|rag|genai)([-_.]|$)`)

// Clues are what we know about one app, gathered by the caller.
type Clues struct {
	Name       string
	Runtime    string
	EnvNames   []string
	RolePolicy string // attached and inline policy names and documents, joined
}

// Candidate is one function as shown in the wizard.
type Candidate struct {
	Name        string   `json:"name"` // id we use: function name, ecs:<cluster>/<service>, or eks:<cluster>/<namespace>/<kind>/<name>
	Title       string   `json:"title"`
	Kind        string   `json:"kind"`
	Runtime     string   `json:"runtime"`
	Language    string   `json:"language"`
	Score       int      `json:"score"`
	Clues       []string `json:"clues"`
	Recommended bool     `json:"recommended"`
	Connected   bool     `json:"connected"`
	// On Kubernetes the owner adds the setting themselves.
	Manual  bool   `json:"manual,omitempty"`
	Cluster string `json:"cluster,omitempty"`
	Setting string `json:"setting,omitempty"`
	Value   string `json:"value,omitempty"` // holds the proxy's secret: for admins only
}

// A key we can work with is worth 3; a name hint, or AI we cannot count yet, is
// worth 1. Pre-ticked at 3 or more.
const recommendAt = 3

// ecsRuntime stands for "whatever is in the container".
const ecsRuntime = "ecs"

func language(runtime string) string {
	switch {
	case strings.HasPrefix(runtime, "python"):
		return "Python"
	case strings.HasPrefix(runtime, "java"):
		return "Java"
	case strings.HasPrefix(runtime, "nodejs"):
		return "Node.js"
	case strings.HasPrefix(runtime, "dotnet"):
		return ".NET"
	case strings.HasPrefix(runtime, "ruby"):
		return "Ruby"
	case strings.HasPrefix(runtime, "provided"):
		return "custom (e.g. Go, Rust)"
	case runtime == ecsRuntime, runtime == eksRuntime:
		return "container"
	case runtime == "":
		return "container image"
	}
	return runtime
}

// Score rates how likely a function is to call AI models.
func Score(c Clues, connected bool) Candidate {
	out := Candidate{Name: c.Name, Title: Label(c.Name), Kind: kindOf(c.Name), Runtime: c.Runtime, Language: language(c.Runtime), Connected: connected}
	names := map[string]bool{}
	for _, n := range c.EnvNames {
		names[strings.ToUpper(n)] = true
	}
	has := func(list []string) (found []string) {
		for _, k := range list {
			if names[k] {
				found = append(found, k)
			}
		}
		return found
	}
	if keys := has(aiKeyNames); len(keys) > 0 {
		out.Score += 3
		out.Clues = append(out.Clues, "has setting "+strings.Join(keys, ", "))
	}
	if p := strings.ToLower(c.RolePolicy); strings.Contains(p, "bedrock:invokemodel") || strings.Contains(p, "bedrock:*") || strings.Contains(p, "amazonbedrockfullaccess") {
		out.Score++
		out.Clues = append(out.Clues, "may call Amazon Bedrock, which we cannot count yet")
	}
	if keys := has(otherKeyNames); len(keys) > 0 {
		out.Score++
		out.Clues = append(out.Clues, "has setting "+strings.Join(keys, ", ")+", a provider we cannot count yet unless the app calls it through an OpenAI library")
	}
	if aiNameWords.MatchString(Label(c.Name)) {
		out.Score++
		out.Clues = append(out.Clues, "name suggests AI")
	}
	if len(out.Clues) == 0 {
		out.Clues = []string{"no AI clues found"}
	}
	out.Recommended = out.Score >= recommendAt
	return out
}

// SortCandidates puts likely AI apps first, then by name.
func SortCandidates(cs []Candidate) {
	sort.SliceStable(cs, func(i, j int) bool {
		if cs[i].Score != cs[j].Score {
			return cs[i].Score > cs[j].Score
		}
		return cs[i].Name < cs[j].Name
	})
}

// CodeVersion turns Lambda's base64 CodeSha256 into a short label like "v-1a2b3c4",
// so each new deployment shows up as a new version on the dashboard.
func CodeVersion(codeSha256 string) string {
	raw, err := base64.StdEncoding.DecodeString(codeSha256)
	if err != nil || len(raw) < 4 {
		return "v-unknown"
	}
	return "v-" + hex.EncodeToString(raw)[:7]
}

// ProxyURLFor is the base URL one app should use: labelled with its name and version.
func ProxyURLFor(proxyBase, app, version string) string {
	return strings.TrimRight(proxyBase, "/") + "/a/" + url.PathEscape(app) + "/" + url.PathEscape(version) + "/v1"
}

// ConnectEnv returns the app's settings with its AI address pointed at the proxy.
// The app's own address is kept so Disconnect can restore it.
func ConnectEnv(env map[string]string, proxyBase, app, version string) map[string]string {
	out := make(map[string]string, len(env)+3)
	for k, v := range env {
		out[k] = v
	}
	if _, already := env[ConnectedVar]; !already {
		if orig, ok := env[BaseURLVar]; ok {
			out[OriginalVar] = orig
		} else {
			out[OriginalVar] = unsetMarker
		}
	}
	out[BaseURLVar] = ProxyURLFor(proxyBase, app, version)
	out[ConnectedVar] = strings.TrimRight(proxyBase, "/")
	return out
}

// DisconnectEnv undoes ConnectEnv.
func DisconnectEnv(env map[string]string) map[string]string {
	out := make(map[string]string, len(env))
	for k, v := range env {
		out[k] = v
	}
	if _, connected := env[ConnectedVar]; !connected {
		return out
	}
	switch orig := env[OriginalVar]; orig {
	case unsetMarker, "":
		delete(out, BaseURLVar)
	default:
		out[BaseURLVar] = orig
	}
	delete(out, OriginalVar)
	delete(out, ConnectedVar)
	return out
}

// IsConnected reports whether an app's settings already point at this proxy.
func IsConnected(env map[string]string, proxyBase string) bool {
	return proxyBase != "" && env[ConnectedVar] == strings.TrimRight(proxyBase, "/")
}

var accountID = regexp.MustCompile(`^\d{12}$`)

func ValidAccountID(id string) bool { return accountID.MatchString(id) }

var regionName = regexp.MustCompile(`^[a-z]{2}(-[a-z]+)+-\d$`)

// ValidRegion keeps the region safe to put in a link.
func ValidRegion(r string) bool { return regionName.MatchString(r) }

// providerFor checks the customer's choice of AI provider: the name used in
// prices, and the address the proxy forwards to.
func providerFor(name, address, hive string) (string, string, bool) {
	switch name {
	case "", "hive":
		return "hive", hive, true
	case "openai":
		return "openai", "https://api.openai.com/v1", true
	case "other":
		u, err := url.Parse(strings.TrimRight(strings.TrimSpace(address), "/"))
		// The app's AI key goes to this address, so it must be encrypted.
		ok := err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && u.RawQuery == "" && u.Fragment == "" && len(address) <= 300
		if !ok {
			return "", "", false
		}
		return "other", u.String(), true
	}
	return "", "", false
}

// StackName is the customer stack's name for a tenant.
func StackName(tenant string) string { return "aq-connector-" + tenant }

// RoleName is the permission role the customer stack creates for us.
func RoleName(tenant string) string { return "aq-connector-" + tenant }

// QuickCreateURL opens the customer's AWS console with our stack filled in.
func QuickCreateURL(region, templateURL, tenant string, params map[string]string) string {
	q := url.Values{}
	q.Set("templateURL", templateURL)
	q.Set("stackName", StackName(tenant))
	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		q.Set("param_"+k, params[k])
	}
	return "https://" + region + ".console.aws.amazon.com/cloudformation/home?region=" + region +
		"#/stacks/quickcreate?" + q.Encode()
}
