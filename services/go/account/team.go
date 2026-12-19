package main

// The people of one customer. An admin invites teammates; Amazon Cognito
// emails them a temporary password. The customer someone belongs to is set
// here, from the admin's own sign-in, and nobody can change it themselves.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit/tenants"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	cognitotypes "github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// mostMembers keeps a mistake (or a stolen session) from emailing the world.
const mostMembers = 50

type Member struct {
	Email   string `json:"email"`
	Role    string `json:"role"` // admin | viewer
	AddedBy string `json:"added_by"`
	AddedMs int64  `json:"added_ms"`
	// Cognito's own names for this person's sign-ins: one for a password, one
	// for Google. They stay the same if the person changes their email address,
	// so removing them always finds them.
	Logins []string `json:"logins,omitempty"`
}

// logins is how to find someone's sign-ins; people added before we kept them have only an address.
func (m Member) logins() []string {
	if len(m.Logins) == 0 {
		return []string{m.Email}
	}
	return m.Logins
}

// people manages sign-ins. Cognito on AWS; tests put a stand-in here.
type people interface {
	// Invite returns the new sign-in's name, or errTaken if the address already has one.
	Invite(ctx context.Context, tenant, email, role string) (string, error)
	SetRole(ctx context.Context, login, role string) error
	Remove(ctx context.Context, login string) error
	// For sign-up (signup.go).
	Look(ctx context.Context, login string) (Person, error)
	Find(ctx context.Context, email string) ([]string, error)
	Join(ctx context.Context, login, tenant, role string) error
}

var errTaken = errors.New("taken")

type cognitoPeople struct {
	api  *cognitoidentityprovider.Client
	pool string
}

func (c cognitoPeople) Invite(ctx context.Context, tenant, email, role string) (string, error) {
	attr := func(k, v string) cognitotypes.AttributeType {
		return cognitotypes.AttributeType{Name: aws.String(k), Value: aws.String(v)}
	}
	create := func() (*cognitoidentityprovider.AdminCreateUserOutput, error) {
		return c.api.AdminCreateUser(ctx, &cognitoidentityprovider.AdminCreateUserInput{
			UserPoolId: &c.pool, Username: &email,
			UserAttributes: []cognitotypes.AttributeType{attr("email", email), attr("email_verified", "true"), attr("custom:tenant", tenant)},
		})
	}
	out, err := create()
	var exists *cognitotypes.UsernameExistsException
	if errors.As(err, &exists) {
		// Anyone can start a sign-up with someone else's address. One that was
		// never confirmed must not keep the real owner from being invited.
		old, lookErr := c.api.AdminGetUser(ctx, &cognitoidentityprovider.AdminGetUserInput{UserPoolId: &c.pool, Username: &email})
		if lookErr != nil || old.UserStatus != cognitotypes.UserStatusTypeUnconfirmed {
			return "", errTaken
		}
		if err := c.Remove(ctx, aws.ToString(old.Username)); err != nil {
			return "", err
		}
		out, err = create()
	}
	if err != nil {
		return "", err
	}
	login := email
	if out.User != nil && out.User.Username != nil {
		login = *out.User.Username
	}
	if err := c.SetRole(ctx, login, role); err != nil {
		// Without a role they could sign in and see nothing useful; undo, so inviting again works.
		_ = c.Remove(ctx, login)
		return "", err
	}
	return login, nil
}

func (c cognitoPeople) SetRole(ctx context.Context, login, role string) error {
	other := "viewer"
	if role == "viewer" {
		other = "admin"
	}
	if _, err := c.api.AdminRemoveUserFromGroup(ctx, &cognitoidentityprovider.AdminRemoveUserFromGroupInput{UserPoolId: &c.pool, Username: &login, GroupName: &other}); err != nil {
		return err
	}
	_, err := c.api.AdminAddUserToGroup(ctx, &cognitoidentityprovider.AdminAddUserToGroupInput{UserPoolId: &c.pool, Username: &login, GroupName: &role})
	return err
}

func (c cognitoPeople) Remove(ctx context.Context, login string) error {
	_, err := c.api.AdminDeleteUser(ctx, &cognitoidentityprovider.AdminDeleteUserInput{UserPoolId: &c.pool, Username: &login})
	var gone *cognitotypes.UserNotFoundException
	if errors.As(err, &gone) {
		return nil
	}
	return err
}

// --- storage: table tenants, pk = MEMBERS#<customer>, sk = email ---

func memberKey(tenant, email string) map[string]ddbtypes.AttributeValue {
	return map[string]ddbtypes.AttributeValue{
		"pk": &ddbtypes.AttributeValueMemberS{Value: "MEMBERS#" + tenant}, "sk": &ddbtypes.AttributeValueMemberS{Value: email},
	}
}

func (s *server) members(ctx context.Context, tenant string) ([]Member, error) {
	out, err := s.db.Query(ctx, &dynamodb.QueryInput{
		TableName: aws.String(tenants.Table), KeyConditionExpression: aws.String("pk = :pk"),
		ExpressionAttributeValues: map[string]ddbtypes.AttributeValue{":pk": &ddbtypes.AttributeValueMemberS{Value: "MEMBERS#" + tenant}},
	})
	if err != nil {
		return nil, err
	}
	all := []Member{}
	for _, it := range out.Items {
		var m Member
		if d, ok := it["data"].(*ddbtypes.AttributeValueMemberS); ok && json.Unmarshal([]byte(d.Value), &m) == nil {
			all = append(all, m)
		}
	}
	return all, nil
}

func (s *server) saveMember(ctx context.Context, tenant string, m Member) error {
	data, _ := json.Marshal(m)
	item := memberKey(tenant, m.Email)
	item["data"] = &ddbtypes.AttributeValueMemberS{Value: string(data)}
	_, err := s.db.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(tenants.Table), Item: item})
	return err
}

// --- rules, kept apart so they are easy to test ---

func cleanEmail(raw string) (string, bool) {
	e := strings.ToLower(strings.TrimSpace(raw))
	a, err := mail.ParseAddress(e)
	// Quotes and backslashes are legal but never real, and would need care in searches.
	return e, err == nil && a.Address == e && len(e) <= 200 && !strings.ContainsAny(e, `"\`)
}

// teamProblem says why a change is not allowed ("" = fine). newRole "" = remove.
func teamProblem(all []Member, by, email, newRole string) string {
	admins, known := 0, false
	wasAdmin := false
	for _, m := range all {
		if m.Role == "admin" {
			admins++
		}
		if m.Email == email {
			known, wasAdmin = true, m.Role == "admin"
		}
	}
	switch {
	case newRole != "" && newRole != "admin" && newRole != "viewer":
		return "role must be admin or viewer"
	case newRole == "" && !known:
		return "that person is not in your team"
	case known && email == strings.ToLower(by) && newRole != "admin":
		return "you cannot remove yourself or give up admin; ask another admin"
	case wasAdmin && newRole != "admin" && admins <= 1:
		return "your team needs at least one admin"
	case !known && len(all) >= mostMembers:
		return "a team can have up to 50 people"
	}
	return ""
}

// --- API ---

// GET /v1/team?tenant=dev
func (s *server) listTeam(w http.ResponseWriter, r *http.Request) {
	all, err := s.members(r.Context(), envOr(r.URL.Query().Get("tenant"), "dev"))
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	for i := range all {
		all[i].Logins = nil // ours to know
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": all, "invites_available": s.people != nil})
}

// stillAdmin: is this person an admin in the team list right now? Without a
// sign-in service there is no such list, and the caller's role stands.
func (s *server) stillAdmin(ctx context.Context, tenant, user string) (bool, error) {
	if s.people == nil {
		return true, nil
	}
	team, err := s.members(ctx, tenant)
	if err != nil {
		return false, err
	}
	found := false
	for _, m := range team {
		if inHeader(m.Email) != strings.ToLower(user) {
			continue
		}
		if m.Role != "admin" {
			return false, nil
		}
		found = true
	}
	return found, nil
}

// inHeader writes an address as the dashboard sends it (dashboard/src/lib/backend.ts):
// in JavaScript's own units, with anything but plain ASCII as "?".
func inHeader(email string) string {
	var b strings.Builder
	for _, u := range utf16.Encode([]rune(email)) {
		if u < 0x21 || u > 0x7e {
			u = '?'
		}
		b.WriteByte(byte(u))
	}
	return b.String()
}

// adminOnly answers for someone who is not an admin any more.
func (s *server) adminOnly(w http.ResponseWriter, r *http.Request, tenant string) bool {
	still, err := s.stillAdmin(r.Context(), tenant, r.Header.Get("x-aq-user"))
	if err != nil {
		slog.Warn("could not check the team", "err", err)
		fail(w, http.StatusServiceUnavailable, "could not check your permission; try again")
	} else if !still {
		fail(w, http.StatusForbidden, "only admins may do this")
	}
	return err == nil && still
}

// mayManageTeam checks the role (Cedar), the team list, and that sign-in exists here.
func (s *server) mayManageTeam(w http.ResponseWriter, r *http.Request, tenant string) bool {
	allowed, err := s.may(r, tenant, "manage_team", "*")
	switch {
	case err != nil:
		slog.Warn("could not check permission", "err", err)
		fail(w, http.StatusServiceUnavailable, "could not check your permission; try again")
	case !allowed:
		fail(w, http.StatusForbidden, "only admins may do this")
	case s.people == nil:
		fail(w, http.StatusConflict, "inviting people works once the platform runs on AWS")
	default:
		return true
	}
	return false
}

// PUT /v1/team {tenant, email, role}: invite someone, or change their role.
func (s *server) putMember(w http.ResponseWriter, r *http.Request) {
	var req struct{ Tenant, Email, Role string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req) != nil {
		fail(w, http.StatusBadRequest, "bad json")
		return
	}
	email, ok := cleanEmail(req.Email)
	if !ok || req.Role == "" {
		fail(w, http.StatusBadRequest, "a valid email address and a role are required")
		return
	}
	ctx, tenant, by := r.Context(), envOr(req.Tenant, "dev"), r.Header.Get("x-aq-user")
	if !s.mayManageTeam(w, r, tenant) {
		return
	}
	all, err := s.members(ctx, tenant)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	if why := teamProblem(all, by, email, req.Role); why != "" {
		fail(w, http.StatusConflict, why)
		return
	}
	m, known := Member{Email: email, Role: req.Role, AddedBy: by, AddedMs: time.Now().UnixMilli()}, false
	for _, old := range all {
		if old.Email == email {
			m.AddedBy, m.AddedMs, m.Logins, known = old.AddedBy, old.AddedMs, old.Logins, true
		}
	}
	// Only someone already in this team may have their role changed, so an
	// admin can never touch another customer's people.
	if known {
		for _, login := range m.logins() {
			err = errors.Join(err, s.people.SetRole(ctx, login, req.Role))
		}
	} else if taken, findErr := s.belongsSomewhere(ctx, email); findErr != nil {
		err = findErr
	} else if taken {
		err = errTaken
	} else {
		var login string
		login, err = s.people.Invite(ctx, tenant, email, req.Role)
		m.Logins = []string{login}
	}
	if errors.Is(err, errTaken) {
		fail(w, http.StatusConflict, "this address cannot be invited; it may already have an account")
		return
	} else if err != nil {
		slog.Error("could not change the team", "tenant", tenant, "err", err)
		fail(w, http.StatusBadGateway, "that did not work; try again")
		return
	}
	if err := s.saveMember(ctx, tenant, m); err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	what := "Invited " + email + " as " + req.Role
	if known {
		what = email + " is now " + req.Role
	}
	s.writeDown(ctx, tenant, by, "*", what)
	writeJSON(w, http.StatusOK, m)
}

// DELETE /v1/team?tenant=dev&email=...
func (s *server) deleteMember(w http.ResponseWriter, r *http.Request) {
	ctx, tenant, by := r.Context(), envOr(r.URL.Query().Get("tenant"), "dev"), r.Header.Get("x-aq-user")
	if !s.mayManageTeam(w, r, tenant) {
		return
	}
	email, _ := cleanEmail(r.URL.Query().Get("email"))
	all, err := s.members(ctx, tenant)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	if why := teamProblem(all, by, email, ""); why != "" {
		fail(w, http.StatusConflict, why)
		return
	}
	for _, m := range all {
		if m.Email == email {
			for _, login := range m.logins() {
				err = errors.Join(err, s.people.Remove(ctx, login))
			}
		}
	}
	if err != nil {
		slog.Error("could not remove a person", "tenant", tenant, "err", err)
		fail(w, http.StatusBadGateway, "that did not work; try again")
		return
	}
	if _, err := s.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: aws.String(tenants.Table), Key: memberKey(tenant, email)}); err != nil {
		fail(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}
	s.writeDown(ctx, tenant, by, "*", "Removed "+email+" from the team")
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
