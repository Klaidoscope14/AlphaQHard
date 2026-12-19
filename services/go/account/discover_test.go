package main

import (
	"net/url"
	"strings"
	"testing"
)

func TestStrongCluesAreRecommended(t *testing.T) {
	c := Score(Clues{Name: "gift-shop-python", Runtime: "python3.13", EnvNames: []string{"HIVE_API_KEY", "TABLE"}}, false)
	if !c.Recommended || c.Score != 3 || c.Language != "Python" {
		t.Fatalf("got %+v", c)
	}
}

// Their libraries ignore OPENAI_BASE_URL, so connecting them would count nothing.
func TestAIWeCannotCountIsShownButNotTicked(t *testing.T) {
	all := Clues{Name: "support-agent", Runtime: "java21", EnvNames: []string{"ANTHROPIC_API_KEY"}, RolePolicy: `{"Action":"bedrock:InvokeModel"}`}
	b := Score(all, false)
	if b.Score == 0 || len(b.Clues) != 3 || !strings.Contains(strings.Join(b.Clues, " "), "cannot count yet") {
		t.Fatalf("the owner should see why: %+v", b)
	}
	b = Score(Clues{Name: "summariser", EnvNames: all.EnvNames, RolePolicy: all.RolePolicy}, false)
	if b.Recommended {
		t.Fatalf("must not be pre-ticked: %+v", b)
	}
	all.EnvNames = append(all.EnvNames, "OPENAI_API_KEY")
	if !Score(all, false).Recommended {
		t.Fatal("an app that also has an OpenAI key can be connected")
	}
}

func TestNameAloneIsNotEnough(t *testing.T) {
	c := Score(Clues{Name: "support-bot", Runtime: "nodejs22.x"}, false)
	if c.Recommended || c.Score != 1 {
		t.Fatalf("a name hint alone should not pre-tick: %+v", c)
	}
	n := Score(Clues{Name: "image-resizer", Runtime: "nodejs22.x"}, false)
	if n.Score != 0 || n.Clues[0] != "no AI clues found" {
		t.Fatalf("got %+v", n)
	}
	// "aid" or "maintain" must not count as "ai".
	if Score(Clues{Name: "maintain-aid"}, false).Score != 0 {
		t.Fatal("partial words must not match")
	}
}

func TestSortPutsLikelyAppsFirst(t *testing.T) {
	cs := []Candidate{{Name: "b", Score: 0}, {Name: "a", Score: 3}, {Name: "c", Score: 3}}
	SortCandidates(cs)
	if cs[0].Name != "a" || cs[1].Name != "c" || cs[2].Name != "b" {
		t.Fatalf("got %v", cs)
	}
}

func TestConnectAndDisconnectRestoreTheAppsOwnSetting(t *testing.T) {
	orig := map[string]string{"OPENAI_BASE_URL": "https://api-cdn.thehive.ai/api/v3", "HIVE_API_KEY": "k"}
	on := ConnectEnv(orig, "https://px.lambda-url.aws/s/sec/", "gift-shop", "v-1a2b3c4")
	if on["OPENAI_BASE_URL"] != "https://px.lambda-url.aws/s/sec/a/gift-shop/v-1a2b3c4/v1" {
		t.Fatalf("base url %q", on["OPENAI_BASE_URL"])
	}
	if on["HIVE_API_KEY"] != "k" || !IsConnected(on, "https://px.lambda-url.aws/s/sec") {
		t.Fatal("other settings must be kept and the app marked connected")
	}
	// Connecting twice (e.g. a new version) must not lose the original.
	again := ConnectEnv(on, "https://px.lambda-url.aws/s/sec", "gift-shop", "v-9999999")
	off := DisconnectEnv(again)
	if off["OPENAI_BASE_URL"] != orig["OPENAI_BASE_URL"] || len(off) != len(orig) {
		t.Fatalf("not restored: %v", off)
	}
}

func TestDisconnectRemovesASettingTheAppNeverHad(t *testing.T) {
	off := DisconnectEnv(ConnectEnv(map[string]string{"X": "1"}, "https://p", "a", "v"))
	if _, ok := off["OPENAI_BASE_URL"]; ok || off["X"] != "1" || len(off) != 1 {
		t.Fatalf("got %v", off)
	}
}

func TestCodeVersion(t *testing.T) {
	// base64 of bytes 1a 2b 3c 4d ...
	if v := CodeVersion("Gis8TV5vcIGSo7TF1uf4CRorPE1eb3CBkqO0xdbn+Ak="); v != "v-1a2b3c4" {
		t.Fatalf("got %s", v)
	}
	if CodeVersion("not base64!") != "v-unknown" {
		t.Fatal("bad input should not crash")
	}
}

func TestQuickCreateURL(t *testing.T) {
	u := QuickCreateURL("ap-south-1", "https://b.s3.amazonaws.com/customer.json", "dev", map[string]string{"TenantId": "dev", "ExternalId": "x y"})
	if !strings.HasPrefix(u, "https://ap-south-1.console.aws.amazon.com/cloudformation/home?region=ap-south-1#/stacks/quickcreate?") {
		t.Fatal(u)
	}
	q, _ := url.ParseQuery(strings.SplitN(u, "?", 3)[2])
	if q.Get("stackName") != "aq-connector-dev" || q.Get("param_ExternalId") != "x y" || q.Get("templateURL") == "" {
		t.Fatalf("params %v", q)
	}
}

func TestValidAccountID(t *testing.T) {
	if !ValidAccountID("123456789012") || ValidAccountID("12345") || ValidAccountID("12345678901a") {
		t.Fatal("account id check wrong")
	}
}

func TestValidRegion(t *testing.T) {
	if !ValidRegion("ap-south-1") || !ValidRegion("us-gov-west-1") || ValidRegion("evil.example/#") || ValidRegion("") {
		t.Fatal("region check wrong")
	}
}
