package main

import "testing"

func TestTeamRules(t *testing.T) {
	team := []Member{{Email: "asha@acme.test", Role: "admin"}, {Email: "ravi@acme.test", Role: "viewer"}}
	two := append([]Member{{Email: "meera@acme.test", Role: "admin"}}, team...)
	for _, c := range []struct {
		what            string
		all             []Member
		by, email, role string
		ok              bool
	}{
		{"invite", team, "asha@acme.test", "new@acme.test", "viewer", true},
		{"promote", team, "asha@acme.test", "ravi@acme.test", "admin", true},
		{"remove a viewer", team, "asha@acme.test", "ravi@acme.test", "", true},
		{"made-up role", team, "asha@acme.test", "new@acme.test", "owner", false},
		{"remove yourself", two, "Asha@acme.test", "asha@acme.test", "", false},
		{"demote yourself", two, "asha@acme.test", "asha@acme.test", "viewer", false},
		{"remove another admin", two, "asha@acme.test", "meera@acme.test", "", true},
		{"remove the last admin", team, "someone@acme.test", "asha@acme.test", "", false},
		{"remove a stranger", team, "asha@acme.test", "x@other.test", "", false},
		{"too many", make([]Member, mostMembers), "asha@acme.test", "new@acme.test", "viewer", false},
	} {
		if why := teamProblem(c.all, c.by, c.email, c.role); (why == "") != c.ok {
			t.Errorf("%s: %q", c.what, why)
		}
	}
}

func TestCleanEmail(t *testing.T) {
	if e, ok := cleanEmail(" Asha@Acme.test "); !ok || e != "asha@acme.test" {
		t.Fatal(e, ok)
	}
	for _, bad := range []string{"", "asha", "Asha <a@b.test>", "a@b.test, c@d.test", "a@b.test\nx"} {
		if _, ok := cleanEmail(bad); ok {
			t.Errorf("accepted %q", bad)
		}
	}
}

func TestProviderChoice(t *testing.T) {
	for _, c := range []struct{ name, url, want string }{
		{"", "", "https://hive.test/v3"}, {"hive", "https://ignored.test", "https://hive.test/v3"}, {"openai", "", "https://api.openai.com/v1"},
		{"other", "https://ai.acme.test/v1/", "https://ai.acme.test/v1"},
		{"other", "", ""}, {"other", "http://ai.acme.test/v1", ""}, {"other", "https://user:pw@ai.acme.test", ""}, {"other", "https://ai.acme.test/v1?key=1", ""},
		{"made-up", "", ""},
	} {
		_, got, ok := providerFor(c.name, c.url, "https://hive.test/v3")
		if ok != (c.want != "") || (ok && got != c.want) {
			t.Errorf("%s %s: %s %v", c.name, c.url, got, ok)
		}
	}
}
