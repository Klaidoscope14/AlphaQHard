package main

// Open sign-up. Anyone may create a sign-in, with a password (Cognito confirms
// the email address first) or with Google (which confirms it for us). On their
// first visit the dashboard asks us for a workspace: a new customer with this
// person as its only admin.
//
// Cognito keeps a password and a Google sign-in apart, even for one address. If
// the address already belongs to a team, the new sign-in joins the same person
// there; otherwise someone could end up with two workspaces, or an invited
// teammate who picks Google would land in an empty one.
//
// We decide from what Cognito says about the person, not from the request, so
// nobody who already belongs to a customer can be moved to another one.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/Klaidoscope14/AlphaQHard/services/go/kit/tenants"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider"
	cognitotypes "github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider/types"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// Person is what Cognito knows about a sign-in.
type Person struct {
	Email     string
	Tenant    string // "" until they belong to a customer
	Confirmed bool   // proved that the address is theirs
}

func (c cognitoPeople) Look(ctx context.Context, id string) (Person, error) {
	out, err := c.api.AdminGetUser(ctx, &cognitoidentityprovider.AdminGetUserInput{UserPoolId: &c.pool, Username: &id})
	if err != nil {
		return Person{}, err
	}
	p, verified := Person{}, false
	for _, a := range out.UserAttributes {
		switch v := aws.ToString(a.Value); aws.ToString(a.Name) {
		case "email":
			p.Email = v
		case "email_verified":
			verified = v == "true"
		case "custom:tenant":
			p.Tenant = v
		}
	}
	p.Confirmed = verified && out.Enabled &&
		(out.UserStatus == cognitotypes.UserStatusTypeConfirmed || out.UserStatus == cognitotypes.UserStatusTypeExternalProvider)
	return p, nil
}

// Find lists every sign-in with this address.
func (c cognitoPeople) Find(ctx context.Context, email string) ([]string, error) {
	out, err := c.api.ListUsers(ctx, &cognitoidentityprovider.ListUsersInput{
		UserPoolId: &c.pool, Limit: aws.Int32(20), Filter: aws.String(`email = "` + email + `"`), // cleanEmail refuses quotes
	})
	if err != nil {
		return nil, err
	}
	var logins []string
	for _, u := range out.Users {
		logins = append(logins, aws.ToString(u.Username))
	}
	return logins, nil
}

// Join comes last in a sign-up: once the customer is set, the sign-in works.
func (c cognitoPeople) Join(ctx context.Context, id, tenant, role string) error {
	if err := c.SetRole(ctx, id, role); err != nil {
		return err
	}
	_, err := c.api.AdminUpdateUserAttributes(ctx, &cognitoidentityprovider.AdminUpdateUserAttributesInput{
		UserPoolId: &c.pool, Username: &id,
		UserAttributes: []cognitotypes.AttributeType{{Name: aws.String("custom:tenant"), Value: &tenant}},
	})
	return err
}

// workspaceFor gives the same person the same id every time, so a sign-up that
// was interrupted, or arrived twice, ends in one workspace. Used in AWS resource
// names: small letters and digits only.
func workspaceFor(id string) string {
	sum := sha256.Sum256([]byte("workspace:" + id))
	return "w" + hex.EncodeToString(sum[:])[:16]
}

// freeWorkspace is the workspace this person may start or finish starting.
// Google gives someone the same sign-in name every time, so a founder who was
// removed from their old workspace would otherwise get back in as its admin.
func (s *server) freeWorkspace(ctx context.Context, id, email string) (string, error) {
	for n := 0; n < 50; n++ {
		tenant := workspaceFor(id)
		if n > 0 {
			tenant = workspaceFor(fmt.Sprintf("%s|%d", id, n))
		}
		team, err := s.members(ctx, tenant)
		if err != nil {
			return "", err
		}
		// Nobody yet, or a sign-up of their own that was interrupted.
		mine := func(m Member) bool { return m.Email == email && slices.Contains(m.logins(), id) }
		if len(team) == 0 || slices.ContainsFunc(team, mine) {
			return tenant, nil
		}
	}
	return "", errors.New("too many workspaces for one sign-in")
}

// mostWorkspaces: every customer adds background work, so a script that signs
// up thousands must not slow everyone down. Raise it with MAX_WORKSPACES.
func mostWorkspaces() int {
	if n, err := strconv.Atoi(envOr(env("MAX_WORKSPACES", ""), "200")); err == nil && n > 0 {
		return n
	}
	return 200
}

func (s *server) workspaces(ctx context.Context) (int, error) {
	n := 0
	for p := dynamodb.NewQueryPaginator(s.db, &dynamodb.QueryInput{
		TableName: aws.String(tenants.Table), KeyConditionExpression: aws.String("pk = :pk"), Select: ddbtypes.SelectCount,
		ExpressionAttributeValues: map[string]ddbtypes.AttributeValue{":pk": &ddbtypes.AttributeValueMemberS{Value: "TENANT"}},
	}); p.HasMorePages(); {
		page, err := p.NextPage(ctx)
		if err != nil {
			return 0, err
		}
		n += int(page.Count)
	}
	return n, nil
}

// addOnce writes a row of the tenants table unless it is already there.
func (s *server) addOnce(ctx context.Context, pk, sk string, v any) error {
	data, _ := json.Marshal(v)
	_, err := s.db.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(tenants.Table), ConditionExpression: aws.String("attribute_not_exists(pk)"),
		Item: map[string]ddbtypes.AttributeValue{
			"pk": &ddbtypes.AttributeValueMemberS{Value: pk}, "sk": &ddbtypes.AttributeValueMemberS{Value: sk},
			"data": &ddbtypes.AttributeValueMemberS{Value: string(data)},
		},
	})
	var there *ddbtypes.ConditionalCheckFailedException
	if errors.As(err, &there) {
		return nil
	}
	return err
}

// belongsSomewhere: does a sign-in with this address already have a customer?
func (s *server) belongsSomewhere(ctx context.Context, email string) (bool, error) {
	logins, err := s.people.Find(ctx, email)
	if err != nil {
		return false, err
	}
	for _, login := range logins {
		if p, err := s.people.Look(ctx, login); err != nil {
			return false, err
		} else if p.Tenant != "" {
			return true, nil
		}
	}
	return false, nil
}

// joinSelf adds a new sign-in to the person who already has this address, if
// there is one. The caller has checked that the address is really theirs.
func (s *server) joinSelf(ctx context.Context, id, email string) (string, error) {
	logins, err := s.people.Find(ctx, email)
	if err != nil {
		return "", err
	}
	for _, login := range logins {
		if login == id {
			continue
		}
		p, err := s.people.Look(ctx, login)
		if err != nil {
			return "", err
		}
		if p.Tenant == "" {
			continue
		}
		team, err := s.members(ctx, p.Tenant)
		if err != nil {
			return "", err
		}
		for _, m := range team {
			if m.Email != email {
				continue
			}
			if !slices.Contains(m.logins(), id) {
				// An invitation nobody has used yet: this person was never asked
				// whether they want to join. As a viewer they cannot connect an
				// AWS account by mistake to a team they do not know.
				if !p.Confirmed && m.Role == "admin" {
					m.Role = "viewer"
					for _, l := range m.logins() {
						if err := s.people.SetRole(ctx, l, m.Role); err != nil {
							return "", err
						}
					}
					s.writeDown(ctx, p.Tenant, email, "*", email+" joined with Google, as a viewer until an admin changes it")
				}
				m.Logins = append(slices.Clone(m.logins()), id)
			}
			// Saved first: a sign-in that works must always be one an admin can remove.
			if err := s.saveMember(ctx, p.Tenant, m); err != nil {
				return "", err
			}
			return p.Tenant, s.people.Join(ctx, id, p.Tenant, m.Role)
		}
	}
	return "", nil
}

var (
	errNotConfirmed = errors.New("the email address is not confirmed")
	errFull         = errors.New("sign-up is full")
)

// welcome gives someone without a customer their own workspace. Safe to repeat.
func (s *server) welcome(ctx context.Context, id string) (string, error) {
	p, err := s.people.Look(ctx, id)
	if err != nil {
		return "", fmt.Errorf("look up the person: %w", err)
	}
	if p.Tenant != "" {
		return p.Tenant, nil
	}
	email, ok := cleanEmail(p.Email)
	if !p.Confirmed || !ok {
		return "", errNotConfirmed
	}
	if tenant, err := s.joinSelf(ctx, id, email); err != nil {
		return "", fmt.Errorf("join the same person: %w", err)
	} else if tenant != "" {
		return tenant, nil
	}
	n, err := s.workspaces(ctx)
	if err != nil {
		return "", fmt.Errorf("count workspaces: %w", err)
	}
	if n >= mostWorkspaces() {
		return "", errFull
	}
	tenant, err := s.freeWorkspace(ctx, id, email)
	if err != nil {
		return "", fmt.Errorf("choose a workspace: %w", err)
	}
	now := time.Now().UnixMilli()
	if err := s.addOnce(ctx, "TENANT", tenant, map[string]any{"added_ms": now}); err != nil {
		return "", fmt.Errorf("save the workspace: %w", err)
	}
	if err := s.addOnce(ctx, "MEMBERS#"+tenant, email, Member{Email: email, Role: "admin", AddedBy: "sign-up", AddedMs: now, Logins: []string{id}}); err != nil {
		return "", fmt.Errorf("save the first member: %w", err)
	}
	if err := s.people.Join(ctx, id, tenant, "admin"); err != nil {
		return "", fmt.Errorf("finish the sign-in: %w", err)
	}
	s.writeDown(ctx, tenant, email, "*", "Created this workspace")
	slog.Info("new workspace", "tenant", tenant)
	return tenant, nil
}

// POST /v1/signup {login}: called by the dashboard after it checked the person's token.
func (s *server) signup(w http.ResponseWriter, r *http.Request) {
	var req struct{ Login string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req) != nil || req.Login == "" || len(req.Login) > 128 {
		fail(w, http.StatusBadRequest, "login is required")
		return
	}
	if s.people == nil {
		fail(w, http.StatusConflict, "sign-up works once the platform runs on AWS")
		return
	}
	tenant, err := s.welcome(r.Context(), req.Login)
	switch {
	case errors.Is(err, errNotConfirmed):
		fail(w, http.StatusForbidden, "confirm your email address first")
	case errors.Is(err, errFull):
		slog.Error("sign-up refused: too many workspaces", "most", mostWorkspaces())
		fail(w, http.StatusServiceUnavailable, "we are not taking new sign-ups right now")
	case err != nil:
		slog.Error("sign-up did not finish", "err", err)
		fail(w, http.StatusBadGateway, "that did not work; try again")
	default:
		writeJSON(w, http.StatusOK, map[string]string{"tenant": tenant})
	}
}
