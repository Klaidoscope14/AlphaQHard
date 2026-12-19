package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

type fakePeople struct {
	all      map[string]Person
	joinFail bool
	joins    []string
}

func (f *fakePeople) Invite(context.Context, string, string, string) (string, error) { return "", nil }
func (f *fakePeople) SetRole(context.Context, string, string) error                  { return nil }
func (f *fakePeople) Remove(context.Context, string) error                           { return nil }
func (f *fakePeople) Look(_ context.Context, id string) (Person, error) {
	p, ok := f.all[id]
	if !ok {
		return p, errors.New("no such person")
	}
	return p, nil
}
func (f *fakePeople) Find(_ context.Context, email string) (out []string, _ error) {
	for id, p := range f.all {
		if p.Email == email {
			out = append(out, id)
		}
	}
	return out, nil
}
func (f *fakePeople) Join(_ context.Context, id, tenant, role string) error {
	if f.joinFail {
		return errors.New("down")
	}
	p := f.all[id]
	p.Tenant = tenant
	f.all[id] = p
	f.joins = append(f.joins, id+" "+tenant+" "+role)
	return nil
}

// tableStub answers DynamoDB's two calls used here and keeps conditional writes honest.
func tableStub(t *testing.T, existing int) (*dynamodb.Client, map[string]string) {
	rows := map[string]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/x-amz-json-1.0")
		if strings.HasSuffix(r.Header.Get("X-Amz-Target"), ".Query") {
			var q struct {
				Select                    string
				ExpressionAttributeValues map[string]map[string]string
			}
			_ = json.Unmarshal(body, &q)
			if q.Select != "COUNT" { // a team
				items := []map[string]map[string]string{}
				for key, data := range rows {
					if strings.HasPrefix(key, q.ExpressionAttributeValues[":pk"]["S"]+"|") {
						items = append(items, map[string]map[string]string{"data": {"S": data}})
					}
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"Items": items, "Count": len(items)})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]int{"Count": existing, "ScannedCount": existing})
			return
		}
		var put struct {
			Item                map[string]map[string]string
			ConditionExpression string
		}
		_ = json.Unmarshal(body, &put)
		key := put.Item["pk"]["S"] + "|" + put.Item["sk"]["S"]
		if _, there := rows[key]; there && put.ConditionExpression != "" {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"__type":"com.amazonaws.dynamodb.v20120810#ConditionalCheckFailedException"}`))
			return
		}
		rows[key] = put.Item["data"]["S"]
		_, _ = w.Write([]byte("{}"))
	}))
	t.Cleanup(srv.Close)
	return dynamodb.New(dynamodb.Options{Region: "x", BaseEndpoint: &srv.URL, Credentials: credentials.NewStaticCredentialsProvider("a", "b", ""), Retryer: aws.NopRetryer{}}), rows
}

func TestSignUpGivesEachPersonTheirOwnWorkspace(t *testing.T) {
	db, rows := tableStub(t, 3)
	f := &fakePeople{all: map[string]Person{
		"asha": {Email: "asha@a.test", Confirmed: true}, "ravi": {Email: "ravi@b.test", Confirmed: true},
		"invited": {Email: "i@a.test", Confirmed: true, Tenant: "acme"}, "unproven": {Email: "boss@acme.test"},
	}}
	s := &server{db: db, people: f, apiKey: "k"}
	ctx := context.Background()

	asha, err := s.welcome(ctx, "asha")
	ravi, err2 := s.welcome(ctx, "ravi")
	if err != nil || err2 != nil || asha == ravi {
		t.Fatal(asha, ravi, err, err2)
	}
	if !regexp.MustCompile(`^[a-z][a-z0-9-]{1,29}$`).MatchString(asha) {
		t.Fatalf("%q cannot be used in AWS names", asha)
	}
	var m Member
	if json.Unmarshal([]byte(rows["MEMBERS#"+asha+"|asha@a.test"]), &m) != nil || m.Role != "admin" || len(m.Logins) != 1 || m.Logins[0] != "asha" {
		t.Fatalf("first member: %+v", m)
	}
	if _, ok := rows["TENANT|"+asha]; !ok {
		t.Fatal("the other services would never see this customer")
	}
	if len(f.joins) != 2 || f.joins[0] != "asha "+asha+" admin" {
		t.Fatal(f.joins)
	}
	// Someone who belongs to a customer stays there, however often this is called.
	if got, err := s.welcome(ctx, "invited"); got != "acme" || err != nil || len(f.joins) != 2 {
		t.Fatal(got, err, f.joins)
	}
	if _, err := s.welcome(ctx, "unproven"); !errors.Is(err, errNotConfirmed) {
		t.Fatal("an unconfirmed address got a workspace:", err)
	}
	if _, err := s.welcome(ctx, "nobody"); err == nil {
		t.Fatal("made-up person accepted")
	}
}

func TestAnInterruptedSignUpFinishesLater(t *testing.T) {
	db, rows := tableStub(t, 0)
	f := &fakePeople{all: map[string]Person{"asha": {Email: "asha@a.test", Confirmed: true}}, joinFail: true}
	s := &server{db: db, people: f}
	if _, err := s.welcome(context.Background(), "asha"); err == nil {
		t.Fatal("should have failed")
	}
	before := len(rows)
	f.joinFail = false
	got, err := s.welcome(context.Background(), "asha")
	if err != nil || got != workspaceFor("asha") || f.all["asha"].Tenant != got {
		t.Fatal(got, err)
	}
	if len(rows) != before+1 { // only the history line is new
		t.Fatalf("a second workspace was made: %v", rows)
	}
}

func TestSignUpStopsWhenFull(t *testing.T) {
	db, rows := tableStub(t, mostWorkspaces())
	s := &server{db: db, people: &fakePeople{all: map[string]Person{"asha": {Email: "asha@a.test", Confirmed: true}}}, apiKey: "k"}
	w := httptest.NewRecorder()
	s.signup(w, httptest.NewRequest("POST", "/v1/signup", strings.NewReader(`{"login":"asha"}`)))
	if w.Code != http.StatusServiceUnavailable || len(rows) != 0 {
		t.Fatal(w.Code, rows)
	}
}

func TestGoogleAndPasswordAreOnePerson(t *testing.T) {
	db, rows := tableStub(t, 0)
	rows["MEMBERS#acme|ravi@acme.test"] = `{"email":"ravi@acme.test","role":"viewer","logins":["sub-ravi"]}`
	f := &fakePeople{all: map[string]Person{
		"sub-ravi": {Email: "ravi@acme.test", Tenant: "acme"}, // invited, has not used the password yet
		"Google_1": {Email: "ravi@acme.test", Confirmed: true},
		"Google_2": {Email: "ravi@acme.test"}, // says it is him, unproven
		"sub-x":    {Email: "new@x.test", Confirmed: true}, "Google_x": {Email: "new@x.test", Confirmed: true},
	}}
	s := &server{db: db, people: f}
	ctx := context.Background()
	if got, err := s.welcome(ctx, "Google_1"); got != "acme" || err != nil {
		t.Fatal(got, err)
	}
	if f.joins[0] != "Google_1 acme viewer" {
		t.Fatal("must keep the role he was given:", f.joins)
	}
	team, _ := s.members(ctx, "acme")
	if len(team) != 1 || strings.Join(team[0].logins(), ",") != "sub-ravi,Google_1" {
		t.Fatalf("removing him must reach both: %+v", team)
	}
	if _, err := s.welcome(ctx, "Google_2"); !errors.Is(err, errNotConfirmed) {
		t.Fatal("an unproven address joined a team:", err)
	}
	first, err := s.welcome(ctx, "Google_x")
	second, err2 := s.welcome(ctx, "sub-x")
	if first != second || err != nil || err2 != nil {
		t.Fatal("two workspaces for one person:", first, second, err, err2)
	}
	if taken, _ := s.belongsSomewhere(ctx, "new@x.test"); !taken {
		t.Fatal("another team could invite them into a second customer")
	}
}

func TestLoginsFallBackToTheAddress(t *testing.T) {
	if got := (Member{Email: "a@b.test"}).logins(); len(got) != 1 || got[0] != "a@b.test" {
		t.Fatal(got)
	}
	if _, ok := cleanEmail(`"a\" or"@b.test`); ok {
		t.Fatal("quotes would break the search for an address")
	}
}

// --- security review of 19 Dec 2026 (pentest/BUGS.md, findings 7, 17 and 18) ---

func TestARemovedFounderDoesNotComeBackAsAdmin(t *testing.T) {
	db, rows := tableStub(t, 1)
	boss := Person{Email: "boss@acme.test", Confirmed: true}
	f := &fakePeople{all: map[string]Person{"Google_42": boss}}
	s := &server{db: db, people: f}
	ctx := context.Background()
	old, err := s.welcome(ctx, "Google_42")
	if err != nil {
		t.Fatal(err)
	}
	rows["MEMBERS#"+old+"|asha@acme.test"] = `{"email":"asha@acme.test","role":"admin"}`
	// Asha removes them; Google gives the same name at the next sign-in.
	delete(rows, "MEMBERS#"+old+"|boss@acme.test")
	f.all["Google_42"] = boss
	next, err := s.welcome(ctx, "Google_42")
	if err != nil || next == old {
		t.Fatal("back in the old workspace:", next, err)
	}
	if _, there := rows["MEMBERS#"+old+"|boss@acme.test"]; there {
		t.Fatal("back in the old team's list")
	}
	// The new one is really theirs, and stays the same.
	f.all["Google_42"] = boss
	if again, err := s.welcome(ctx, "Google_42"); again != next || err != nil {
		t.Fatal(again, next, err)
	}
}

func TestOnlyTodaysAdminsMayAct(t *testing.T) {
	cedar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"allowed":` + map[bool]string{true: "true", false: "false"}[strings.Contains(r.Header.Get("x-aq-roles"), "admin")] + `}`))
	}))
	defer cedar.Close()
	db, rows := tableStub(t, 1)
	rows["MEMBERS#acme|boss@acme.test"] = `{"email":"boss@acme.test","role":"admin"}`
	rows["MEMBERS#acme|demoted@acme.test"] = `{"email":"demoted@acme.test","role":"viewer"}`
	rows["MEMBERS#acme|zoë@acme.test"] = `{"email":"zoë@acme.test","role":"admin"}`
	s := &server{db: db, people: &fakePeople{all: map[string]Person{}}, limitURL: cedar.URL, http: http.DefaultClient}
	act := func(user string, h http.HandlerFunc, method, body string) int {
		r := httptest.NewRequest(method, "/?tenant=acme&email=boss@acme.test", strings.NewReader(body))
		r.Header.Set("x-aq-user", user)
		r.Header.Set("x-aq-roles", "admin") // what their sign-in still says
		w := httptest.NewRecorder()
		h(w, r)
		return w.Code
	}
	for name, try := range map[string]func(string) int{
		"invite": func(u string) int {
			return act(u, s.putMember, "PUT", `{"tenant":"acme","email":"friend@evil.test","role":"admin"}`)
		},
		"remove":       func(u string) int { return act(u, s.deleteMember, "DELETE", "") },
		"roll back":    func(u string) int { return act(u, s.rollback, "POST", `{"tenant":"acme","app":"a","id":"1"}`) },
		"launch a GPU": func(u string) int { return act(u, s.launchGPU, "POST", `{"tenant":"acme","hours":1}`) },
		"stop a GPU":   func(u string) int { return act(u, s.stopGPU, "POST", `{"tenant":"acme"}`) },
		"connect":      func(u string) int { return act(u, s.start, "POST", `{"tenant":"acme","account_id":"123456789012"}`) },
		"find apps":    func(u string) int { return act(u, s.discover, "GET", "") },
		"list apps":    func(u string) int { return act(u, s.listApps, "GET", "") },
	} {
		for _, user := range []string{"demoted@acme.test", "removed@acme.test", ""} {
			if code := try(user); code != http.StatusForbidden {
				t.Errorf("%s by %q answered %d", name, user, code)
			}
		}
	}
	if len(rows) != 3 {
		t.Errorf("something was written: %v", rows)
	}
	// Real admins still may, also with capitals, or letters the dashboard cannot send.
	for _, user := range []string{"boss@acme.test", "Boss@Acme.Test", "zo?@acme.test"} {
		if still, err := s.stillAdmin(context.Background(), "acme", user); !still || err != nil {
			t.Errorf("%s was turned away: %v", user, err)
		}
	}
	// On a laptop there is no sign-in and no team.
	if still, _ := (&server{}).stillAdmin(context.Background(), "dev", ""); !still {
		t.Error("local use must keep working")
	}
}

func TestAnUnusedInvitationMakesNobodyAdmin(t *testing.T) {
	for name, c := range map[string]struct {
		invited Person
		role    string
	}{
		"never used":       {Person{Email: "v@new.test", Tenant: "acme"}, "viewer"},
		"signed in before": {Person{Email: "v@new.test", Tenant: "acme", Confirmed: true}, "admin"},
	} {
		db, rows := tableStub(t, 1)
		rows["MEMBERS#acme|v@new.test"] = `{"email":"v@new.test","role":"admin","logins":["inv"]}`
		f := &fakePeople{all: map[string]Person{"inv": c.invited, "Google_9": {Email: "v@new.test", Confirmed: true}}}
		s := &server{db: db, people: f}
		got, err := s.welcome(context.Background(), "Google_9")
		team, _ := s.members(context.Background(), "acme")
		if got != "acme" || err != nil || f.joins[0] != "Google_9 acme "+c.role || team[0].Role != c.role {
			t.Errorf("%s: %s %v %v %+v", name, got, err, f.joins, team)
		}
	}
}
