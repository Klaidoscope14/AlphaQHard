package main

import "testing"

const (
	px   = "https://px.lambda-url.aws/s/sec"
	sha1 = "Gis8TV5vcIGSo7TF1uf4CRorPE1eb3CBkqO0xdbn+Ak=" // v-1a2b3c4
	sha2 = "/////15vcIGSo7TF1uf4CRorPE1eb3CBkqO0xdbn+Ak=" // v-fffffff
)

func TestCheckDrift(t *testing.T) {
	connected := ConnectEnv(map[string]string{"K": "v"}, px, "shop", CodeVersion(sha1))
	for _, c := range []struct {
		name, sha, want string
		env             map[string]string
	}{
		{"untouched", sha1, AppOK, connected},
		{"new code, setting kept", sha2, AppNewVersion, connected},
		{"deploy removed the setting", sha2, AppDisconnected, map[string]string{"K": "v"}},
		{"deploy put the provider back", sha1, AppDisconnected, map[string]string{BaseURLVar: "https://api-cdn.thehive.ai/api/v3"}},
		{"pointed at someone else's proxy", sha1, AppDisconnected, map[string]string{BaseURLVar: px + "ond/a/shop/v/v1"}},
		{"customer added our line to their own code", sha2, AppOK, map[string]string{BaseURLVar: ProxyURLFor(px, "shop", "release-7")}},
		{"no settings at all", sha1, AppDisconnected, nil},
	} {
		if got, _ := CheckDrift(c.env, px, "shop", c.sha); got != c.want {
			t.Errorf("%s: got %s, want %s", c.name, got, c.want)
		}
	}
	if _, v := CheckDrift(connected, px, "shop", sha2); v != "v-fffffff" {
		t.Fatalf("version %s", v)
	}
}

func TestReconnectAfterADeployKeepsTheNewOriginal(t *testing.T) {
	// The deploy wiped our settings, so what is there now is the app's own again.
	env := ConnectEnv(map[string]string{BaseURLVar: "https://new-provider"}, px, "shop", "v-1")
	if got := DisconnectEnv(env)[BaseURLVar]; got != "https://new-provider" {
		t.Fatal(got)
	}
}

func TestAlertsOnlyWhenWorthIt(t *testing.T) {
	for _, c := range []struct {
		from, to string
		alert    bool
	}{
		{AppOK, AppDisconnected, true}, {AppDisconnected, AppOK, true}, {AppOK, AppMissing, true}, {AppOK, AppNoAccess, true},
		{AppOK, AppNewVersion, false}, {AppNewVersion, AppOK, false},
	} {
		if _, msg := driftMessage("shop", c.from, c.to); (msg != "") != c.alert {
			t.Errorf("%s -> %s: alert %q", c.from, c.to, msg)
		}
	}
}
