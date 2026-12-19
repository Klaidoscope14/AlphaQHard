package main

// Alerts where people are: one Slack channel and one email address list per
// customer. Sending never blocks or fails the alert itself, which is always on
// the dashboard.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/sns"
)

const channelsTable = "channels"

// Channel is where one customer's alerts go.
type Channel struct {
	Kind string `json:"kind"` // slack | email
	// Slack: the webhook address, which works like a password. Email: the address.
	To string `json:"to"`
	// "critical": only what needs a decision. "warning": also warnings.
	Level string `json:"level"`
	// What happened the last time we used it.
	LastError string `json:"last_error,omitempty"`
	LastMs    int64  `json:"last_ms,omitempty"`
}

// Slack's own address only, so nobody can make us call anything else.
var slackPath = regexp.MustCompile(`^/services/[A-Za-z0-9]+/[A-Za-z0-9]+/[A-Za-z0-9]+$`)

func (c Channel) problem() string {
	switch c.Kind {
	case "slack":
		u, err := url.Parse(c.To)
		if err != nil || u.Scheme != "https" || u.Host != "hooks.slack.com" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || !slackPath.MatchString(u.Path) {
			return "use the address Slack gives you: https://hooks.slack.com/services/..."
		}
	case "email":
		a, err := mail.ParseAddress(c.To)
		if err != nil || a.Address != c.To || len(c.To) > 200 {
			return "that is not an email address"
		}
	default:
		return "kind must be slack or email"
	}
	if c.Level != "critical" && c.Level != "warning" {
		return "level must be critical or warning"
	}
	return ""
}

// shown is what the dashboard may see: never the whole Slack address.
func (c Channel) shown() map[string]any {
	to := c.To
	if c.Kind == "slack" {
		to = "hooks.slack.com/…" + c.To[max(0, len(c.To)-4):]
	}
	return map[string]any{"kind": c.Kind, "to": to, "level": c.Level, "last_error": c.LastError, "last_ms": c.LastMs}
}

// wants reports whether an alert of this level goes to this channel.
func (c Channel) wants(level string) bool {
	return level == "critical" || (level == "warning" && c.Level == "warning")
}

// --- sending ---

// mailer sends email. Amazon SNS does it on AWS; tests put a stand-in here.
type mailer interface {
	// Subscribe makes AWS ask the person to confirm their address.
	Subscribe(ctx context.Context, tenant, address string) error
	Unsubscribe(ctx context.Context, tenant, address string) error
	// Confirmed reports whether they did.
	Confirmed(ctx context.Context, tenant, address string) (bool, error)
	Send(ctx context.Context, tenant, subject, body string) error
}

type outbox struct {
	channels func(ctx context.Context, tenant string) ([]Channel, error)
	slack    *http.Client
	mail     mailer // nil: not available here
	appURL   string
	wait     time.Duration // before trying again
	busy     sync.WaitGroup
}

func slackClient() *http.Client {
	return &http.Client{
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// send delivers an alert in the background.
func (o *outbox) send(a Alert) {
	if o == nil || (a.Level != "critical" && a.Level != "warning") {
		return
	}
	o.busy.Add(1)
	go func() {
		defer o.busy.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		all, err := o.channels(ctx, a.Tenant)
		if err != nil {
			slog.Warn("could not read channels; alert is on the dashboard only", "tenant", a.Tenant, "err", err)
			return
		}
		for _, c := range all {
			if !c.wants(a.Level) {
				continue
			}
			if err := o.deliver(ctx, c, a); err != nil {
				slog.Warn("alert not delivered", "tenant", a.Tenant, "channel", c.Kind, "err", err)
			}
		}
	}()
}

// finish waits for messages on their way, up to a limit.
func (o *outbox) finish(most time.Duration) {
	done := make(chan struct{})
	go func() { o.busy.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(most):
	}
}

// Where each alert can be dealt with. Anything else opens Control. {app} is
// the app's name. The dashboard has the same list in src/lib/alerts.ts.
var pageFor = map[string]string{
	"drift": "/connect", "cost_test": "/optimise#tests", "gpu": "/optimise#gpu", "loop": "/control#loops",
	"spike": "/overview?why={app}#why", "spike_over": "/overview?why={app}#why", "release_cost": "/apps/{app}#releases",
	"unpriced": "/settings", "limit_stopped": "/apps/{app}", "budget_warning": "/apps/{app}",
}

func (o *outbox) link(a Alert) string {
	page := "/control"
	if p, ok := pageFor[a.Kind]; ok {
		page = p
	}
	// The name comes from the customer's app, so it must not be able to end the link.
	return strings.TrimRight(o.appURL, "/") + strings.ReplaceAll(page, "{app}", strings.ReplaceAll(url.QueryEscape(a.App), "+", "%20"))
}

// permanent errors are not worth another try.
type permanent struct{ error }

func (o *outbox) deliver(ctx context.Context, c Channel, a Alert) (err error) {
	for try := range 3 {
		if try > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(o.wait << (try - 1)):
			}
		}
		if c.Kind == "slack" {
			err = o.toSlack(ctx, c.To, a)
		} else if o.mail == nil {
			return errors.New("email is not available here")
		} else {
			err = o.mail.Send(ctx, a.Tenant, subject(a), a.Message+"\n\nOpen the dashboard: "+o.link(a))
		}
		var p permanent
		if err == nil || errors.As(err, &p) {
			return err
		}
	}
	return err
}

// Slack reads & < > as markup; a message must not be able to add links or pings.
var slackSafe = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

func (o *outbox) toSlack(ctx context.Context, to string, a Alert) error {
	icon := ":warning:"
	if a.Level == "critical" {
		icon = ":rotating_light:"
	}
	body, _ := json.Marshal(map[string]any{"text": fmt.Sprintf("%s %s\n<%s|Open the dashboard>", icon, slackSafe.Replace(a.Message), o.link(a))})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, to, bytes.NewReader(body))
	if err != nil {
		return permanent{errors.New("bad Slack address")}
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := o.slack.Do(req)
	if err != nil {
		// The error text would contain the address, which is a secret.
		return errors.New("could not reach Slack")
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	switch {
	case resp.StatusCode == http.StatusOK:
		return nil
	case resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500:
		return fmt.Errorf("Slack answered %d", resp.StatusCode)
	default:
		return permanent{fmt.Errorf("Slack refused it (%d); the address may have been removed", resp.StatusCode)}
	}
}

// subject is one plain line: SNS refuses anything else.
func subject(a Alert) string {
	what := map[string]string{
		"limit_hold": "needs your decision", "limit_stopped": "AI calls stopped", "loop": "agent stuck in a loop", "spike": "AI spending spike",
		"release_cost": "new version costs more", "drift": "app disconnected", "budget_warning": "budget nearly used", "unpriced": "uses a model without a price", "test": "test message",
	}[a.Kind]
	if what == "" {
		what = "alert"
	}
	line := []rune("AI Cost Control: " + a.App + " " + what)
	for i, r := range line {
		if r < ' ' || r > '~' {
			line[i] = '?'
		}
	}
	return string(line[:min(len(line), 99)])
}

// --- email through Amazon SNS: one topic per customer ---

type snsAPI interface {
	CreateTopic(context.Context, *sns.CreateTopicInput, ...func(*sns.Options)) (*sns.CreateTopicOutput, error)
	Subscribe(context.Context, *sns.SubscribeInput, ...func(*sns.Options)) (*sns.SubscribeOutput, error)
	Unsubscribe(context.Context, *sns.UnsubscribeInput, ...func(*sns.Options)) (*sns.UnsubscribeOutput, error)
	ListSubscriptionsByTopic(context.Context, *sns.ListSubscriptionsByTopicInput, ...func(*sns.Options)) (*sns.ListSubscriptionsByTopicOutput, error)
	Publish(context.Context, *sns.PublishInput, ...func(*sns.Options)) (*sns.PublishOutput, error)
}

type snsMail struct {
	api    snsAPI
	prefix string
}

// topic finds or creates the customer's topic (creating it twice is harmless).
func (m snsMail) topic(ctx context.Context, tenant string) (*string, error) {
	out, err := m.api.CreateTopic(ctx, &sns.CreateTopicInput{Name: aws.String(m.prefix + tenant)})
	if err != nil {
		return nil, err
	}
	return out.TopicArn, nil
}

func (m snsMail) find(ctx context.Context, tenant, address string) (arn string, topic *string, err error) {
	if topic, err = m.topic(ctx, tenant); err != nil {
		return "", nil, err
	}
	for p := sns.NewListSubscriptionsByTopicPaginator(m.api, &sns.ListSubscriptionsByTopicInput{TopicArn: topic}); p.HasMorePages(); {
		page, err := p.NextPage(ctx)
		if err != nil {
			return "", topic, err
		}
		for _, s := range page.Subscriptions {
			if aws.ToString(s.Endpoint) == address {
				return aws.ToString(s.SubscriptionArn), topic, nil
			}
		}
	}
	return "", topic, nil
}

func (m snsMail) Subscribe(ctx context.Context, tenant, address string) error {
	topic, err := m.topic(ctx, tenant)
	if err != nil {
		return err
	}
	_, err = m.api.Subscribe(ctx, &sns.SubscribeInput{TopicArn: topic, Protocol: aws.String("email"), Endpoint: &address})
	return err
}

func (m snsMail) Confirmed(ctx context.Context, tenant, address string) (bool, error) {
	arn, _, err := m.find(ctx, tenant, address)
	return strings.HasPrefix(arn, "arn:"), err
}

func (m snsMail) Unsubscribe(ctx context.Context, tenant, address string) error {
	arn, _, err := m.find(ctx, tenant, address)
	if err != nil || !strings.HasPrefix(arn, "arn:") {
		return err // never confirmed: AWS drops it by itself
	}
	_, err = m.api.Unsubscribe(ctx, &sns.UnsubscribeInput{SubscriptionArn: &arn})
	return err
}

func (m snsMail) Send(ctx context.Context, tenant, subject, body string) error {
	topic, err := m.topic(ctx, tenant)
	if err != nil {
		return err
	}
	_, err = m.api.Publish(ctx, &sns.PublishInput{TopicArn: topic, Subject: &subject, Message: &body})
	return err
}

// --- storage and API (the dashboard lets only admins change these) ---

func channelKey(tenant, kind string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{"pk": &types.AttributeValueMemberS{Value: tenant}, "sk": &types.AttributeValueMemberS{Value: kind}}
}

func (s *server) channels(ctx context.Context, tenant string) ([]Channel, error) {
	out, err := s.db.Query(ctx, &dynamodb.QueryInput{
		TableName: aws.String(channelsTable), KeyConditionExpression: aws.String("pk = :pk"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":pk": &types.AttributeValueMemberS{Value: tenant}},
	})
	if err != nil {
		return nil, err
	}
	var all []Channel
	for _, it := range out.Items {
		var c Channel
		if d, ok := it["data"].(*types.AttributeValueMemberS); ok && json.Unmarshal([]byte(d.Value), &c) == nil {
			all = append(all, c)
		}
	}
	return all, nil
}

func (s *server) saveChannel(ctx context.Context, tenant string, c Channel) error {
	data, _ := json.Marshal(c)
	item := channelKey(tenant, c.Kind)
	item["data"] = &types.AttributeValueMemberS{Value: string(data)}
	_, err := s.db.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(channelsTable), Item: item})
	return err
}

func isAdmin(r *http.Request) bool {
	for _, role := range strings.Split(r.Header.Get("x-aq-roles"), ",") {
		if strings.TrimSpace(role) == "admin" {
			return true
		}
	}
	return false
}

// GET /v1/channels?tenant=dev
func (s *server) listChannels(w http.ResponseWriter, r *http.Request) {
	tenant := env2(r.URL.Query().Get("tenant"), "dev")
	all, err := s.channels(r.Context(), tenant)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	out := []map[string]any{}
	for _, c := range all {
		v := c.shown()
		if c.Kind == "email" && s.out.mail != nil {
			if ok, err := s.out.mail.Confirmed(r.Context(), tenant, c.To); err == nil {
				v["confirmed"] = ok
			}
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, map[string]any{"channels": out, "email_available": s.out.mail != nil})
}

// PUT /v1/channels {tenant, kind, to, level}. Without `to`, only the level changes.
func (s *server) putChannel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tenant string `json:"tenant"`
		Channel
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&req) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	if !isAdmin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only admins may do this"})
		return
	}
	ctx, tenant := r.Context(), env2(req.Tenant, "dev")
	c := Channel{Kind: req.Kind, To: strings.TrimSpace(req.To), Level: req.Level}
	all, err := s.channels(ctx, tenant)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	old := ""
	for _, was := range all {
		if was.Kind == c.Kind {
			old = was.To
		}
	}
	if c.To == "" {
		c.To = old
	}
	if why := c.problem(); why != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": why})
		return
	}
	if c.Kind == "email" && c.To != old {
		if s.out.mail == nil {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "email alerts work once the platform runs on AWS"})
			return
		}
		if err := s.out.mail.Subscribe(ctx, tenant, c.To); err != nil {
			slog.Warn("could not subscribe", "tenant", tenant, "err", err)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "AWS could not send the confirmation email; try again"})
			return
		}
		if old != "" {
			if err := s.out.mail.Unsubscribe(ctx, tenant, old); err != nil {
				slog.Warn("could not remove the old address", "tenant", tenant, "err", err)
			}
		}
	}
	if err := s.saveChannel(ctx, tenant, c); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, c.shown())
}

// DELETE /v1/channels?tenant=dev&kind=slack
func (s *server) deleteChannel(w http.ResponseWriter, r *http.Request) {
	if !isAdmin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only admins may do this"})
		return
	}
	ctx, tenant, kind := r.Context(), env2(r.URL.Query().Get("tenant"), "dev"), r.URL.Query().Get("kind")
	all, err := s.channels(ctx, tenant)
	if err == nil {
		for _, c := range all {
			if c.Kind == "email" && kind == "email" && s.out.mail != nil {
				err = s.out.mail.Unsubscribe(ctx, tenant, c.To)
			}
		}
	}
	if err == nil {
		_, err = s.db.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: aws.String(channelsTable), Key: channelKey(tenant, kind)})
	}
	if err != nil {
		slog.Warn("could not remove channel", "tenant", tenant, "kind", kind, "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "could not remove it; try again"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// POST /v1/channels/test {tenant, kind}: sends a message now and says if it worked.
func (s *server) testChannel(w http.ResponseWriter, r *http.Request) {
	var req struct{ Tenant, Kind string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&req) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad json"})
		return
	}
	if !isAdmin(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only admins may do this"})
		return
	}
	ctx, tenant := r.Context(), env2(req.Tenant, "dev")
	all, err := s.channels(ctx, tenant)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "storage unavailable"})
		return
	}
	for _, c := range all {
		if c.Kind != req.Kind {
			continue
		}
		c.LastMs, c.LastError = time.Now().UnixMilli(), ""
		a := Alert{Tenant: tenant, Level: "warning", Kind: "test", Message: "This is a test. Alerts from AI Cost Control will arrive here."}
		if err := s.out.deliver(ctx, c, a); err != nil {
			c.LastError = err.Error()
		}
		if err := s.saveChannel(ctx, tenant, c); err != nil {
			slog.Warn("could not note the test result", "err", err)
		}
		if c.LastError != "" {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": c.LastError})
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "set up this channel first"})
}
