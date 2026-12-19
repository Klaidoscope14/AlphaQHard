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
)

const hook = "https://hooks.slack.com/services/T0/B0/secretsecret"

// roundTrip stands in for the network.
type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func answer(code int) *http.Response {
	return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader("ok")), Header: http.Header{}}
}

type fakeMail struct {
	mu   sync.Mutex
	sent []string
}

func (*fakeMail) Subscribe(context.Context, string, string) error         { return nil }
func (*fakeMail) Unsubscribe(context.Context, string, string) error       { return nil }
func (*fakeMail) Confirmed(context.Context, string, string) (bool, error) { return true, nil }
func (f *fakeMail) Send(_ context.Context, tenant, subject, body string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sent = append(f.sent, tenant+"|"+subject+"|"+body)
	return nil
}

func TestOnlySlacksOwnAddressIsAccepted(t *testing.T) {
	ok := func(kind, to string) bool { return Channel{Kind: kind, To: to, Level: "critical"}.problem() == "" }
	if !ok("slack", hook) || !ok("email", "asha@acme.test") {
		t.Fatal("good ones refused")
	}
	for _, bad := range []string{
		"", "http://hooks.slack.com/services/T0/B0/x", "https://hooks.slack.com.evil.test/services/T0/B0/x", "https://evil.test/services/T0/B0/x",
		"https://hooks.slack.com@evil.test/services/T0/B0/x", "https://hooks.slack.com:8443/services/T0/B0/x", "https://hooks.slack.com/services/../x/y",
		"https://hooks.slack.com/services/T0/B0/x?y=1", "http://169.254.169.254/latest/meta-data", hook + "\n",
	} {
		if ok("slack", bad) {
			t.Errorf("accepted %q", bad)
		}
	}
	for _, bad := range []string{"asha", "Asha <asha@acme.test>", "a@b.test\r\nBcc: x@y.test"} {
		if ok("email", bad) {
			t.Errorf("accepted %q", bad)
		}
	}
}

func TestTheSlackAddressIsNeverShown(t *testing.T) {
	out, _ := json.Marshal(Channel{Kind: "slack", To: hook, Level: "critical"}.shown())
	if strings.Contains(string(out), "secretsec") || strings.Contains(string(out), "/B0/") {
		t.Fatal(string(out))
	}
	o := &outbox{slack: &http.Client{Transport: roundTrip(func(*http.Request) (*http.Response, error) { return nil, errors.New("dial " + hook) })}}
	if err := o.deliver(context.Background(), Channel{Kind: "slack", To: hook}, Alert{}); err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatal(err)
	}
}

func TestEachCustomersAlertsGoOnlyToTheirChannels(t *testing.T) {
	var mu sync.Mutex
	var slacked []string
	mail := &fakeMail{}
	o := &outbox{
		appURL: "https://app.test/",
		mail:   mail,
		slack: &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			b, _ := io.ReadAll(r.Body)
			mu.Lock()
			defer mu.Unlock()
			slacked = append(slacked, r.URL.String()+" "+string(b))
			return answer(200), nil
		})},
		channels: func(_ context.Context, tenant string) ([]Channel, error) {
			return map[string][]Channel{
				"acme":  {{Kind: "slack", To: hook, Level: "critical"}, {Kind: "email", To: "a@acme.test", Level: "warning"}},
				"other": {{Kind: "slack", To: "https://hooks.slack.com/services/T9/B9/other", Level: "warning"}},
			}[tenant], nil
		},
	}
	for _, a := range []Alert{
		{Tenant: "acme", App: "bot", Level: "critical", Kind: "loop", Message: "stuck <!channel> & <https://evil.test|click>"},
		{Tenant: "acme", App: "bot", Level: "warning", Kind: "spike", Message: "spike"},
		{Tenant: "acme", App: "bot", Level: "info", Kind: "released", Message: "fine"},
		{Tenant: "nobody", Level: "critical", Message: "x"},
	} {
		o.send(a)
	}
	o.finish(5 * time.Second)
	if len(slacked) != 1 || !strings.HasPrefix(slacked[0], hook) || len(mail.sent) != 2 {
		t.Fatalf("slack %v\nmail %v", slacked, mail.sent)
	}
	var msg struct{ Text string }
	_ = json.Unmarshal([]byte(strings.SplitN(slacked[0], " ", 2)[1]), &msg)
	if strings.Contains(msg.Text, "<!channel>") || strings.Contains(msg.Text, "<https://evil") || !strings.Contains(msg.Text, "<https://app.test/control#loops|") {
		t.Fatal(msg.Text)
	}
}

func TestRetriesOnlyWhatCanWork(t *testing.T) {
	for _, c := range []struct {
		codes []int
		tries int
		ok    bool
	}{{[]int{500, 429, 200}, 3, true}, {[]int{500, 500, 500}, 3, false}, {[]int{404}, 1, false}, {[]int{302}, 1, false}} {
		n := 0
		o := &outbox{slack: &http.Client{Transport: roundTrip(func(*http.Request) (*http.Response, error) { n++; return answer(c.codes[n-1]), nil })}}
		err := o.deliver(context.Background(), Channel{Kind: "slack", To: hook}, Alert{})
		if n != c.tries || (err == nil) != c.ok {
			t.Errorf("%v: %d tries, %v", c.codes, n, err)
		}
	}
}

func TestOnlyAdminsDismissAlerts(t *testing.T) {
	ask := func(roles string) int {
		// Without an id an admin gets no further than the request check.
		r := httptest.NewRequest("POST", "/v1/alerts/dismiss", strings.NewReader("{}"))
		r.Header.Set("x-aq-roles", roles)
		w := httptest.NewRecorder()
		(&server{}).dismiss(w, r)
		return w.Code
	}
	for roles, want := range map[string]int{"viewer": 403, "": 403, "viewer,admin": 400} {
		if got := ask(roles); got != want {
			t.Errorf("roles %q: %d, want %d", roles, got, want)
		}
	}
}

func TestSubjectIsOnePlainLine(t *testing.T) {
	s := subject(Alert{App: "böt\nBcc: x" + strings.Repeat("y", 200), Kind: "loop"})
	if len(s) > 99 || strings.ContainsAny(s, "\n\r") || strings.Contains(s, "ö") {
		t.Fatalf("%q", s)
	}
}

func TestLinksLeadToWhereTheAlertIsDealtWith(t *testing.T) {
	o := &outbox{appURL: "https://app.test/"}
	for _, c := range []struct{ kind, app, want string }{
		{"limit_hold", "bot", "/control"},
		{"spike", "gift shop", "/overview?why=gift%20shop#why"},
		{"release_cost", "bot", "/apps/bot#releases"},
		{"loop", "bot", "/control#loops"},
		// Nothing in a name may change where the link goes, or end it.
		{"spike", "a&at=1#x|<b>", "/overview?why=a%26at%3D1%23x%7C%3Cb%3E#why"},
		{"release_cost", "../connect", "/apps/..%2Fconnect#releases"},
	} {
		if got := o.link(Alert{Kind: c.kind, App: c.app}); got != "https://app.test"+c.want {
			t.Errorf("%s: %s", c.kind, got)
		}
	}
}
