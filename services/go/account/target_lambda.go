package main

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/lambda/types"
)

// lambdaAPI is the part of Lambda we use (tests put a stand-in here).
type lambdaAPI interface {
	ListAliases(context.Context, *lambda.ListAliasesInput, ...func(*lambda.Options)) (*lambda.ListAliasesOutput, error)
	GetFunctionConfiguration(context.Context, *lambda.GetFunctionConfigurationInput, ...func(*lambda.Options)) (*lambda.GetFunctionConfigurationOutput, error)
	UpdateFunctionConfiguration(context.Context, *lambda.UpdateFunctionConfigurationInput, ...func(*lambda.Options)) (*lambda.UpdateFunctionConfigurationOutput, error)
	PublishVersion(context.Context, *lambda.PublishVersionInput, ...func(*lambda.Options)) (*lambda.PublishVersionOutput, error)
	UpdateAlias(context.Context, *lambda.UpdateAliasInput, ...func(*lambda.Options)) (*lambda.UpdateAliasOutput, error)
	ListVersionsByFunction(context.Context, *lambda.ListVersionsByFunctionInput, ...func(*lambda.Options)) (*lambda.ListVersionsByFunctionOutput, error)
}

// lambdaTarget is one function. If it has an alias, callers use the published
// version the alias points at, whose settings are frozen. So to change them we
// publish a new version and move the alias.
type lambdaTarget struct {
	api   lambdaAPI
	name  string
	every time.Duration // how often to look while waiting
}

type lambdaRev struct {
	cfg   *lambda.GetFunctionConfigurationOutput
	alias *types.AliasConfiguration // nil: callers use the function directly
}

func (t lambdaTarget) config(ctx context.Context, qualifier *string) (*lambda.GetFunctionConfigurationOutput, error) {
	got, err := t.api.GetFunctionConfiguration(ctx, &lambda.GetFunctionConfigurationInput{FunctionName: &t.name, Qualifier: qualifier})
	var gone *types.ResourceNotFoundException
	if errors.As(err, &gone) {
		return nil, errGone
	}
	return got, err
}

func variables(e *types.EnvironmentResponse) map[string]string {
	if e == nil || e.Variables == nil {
		return map[string]string{}
	}
	return e.Variables
}

func (t lambdaTarget) Read(ctx context.Context) (Running, error) {
	var gone *types.ResourceNotFoundException
	found, err := t.api.ListAliases(ctx, &lambda.ListAliasesInput{FunctionName: &t.name})
	if errors.As(err, &gone) {
		return Running{}, errGone
	} else if err != nil {
		return Running{}, err
	}
	var rev lambdaRev
	var qualifier *string
	switch len(found.Aliases) {
	case 0:
	case 1:
		rev.alias = &found.Aliases[0]
		if r := rev.alias.RoutingConfig; r != nil && len(r.AdditionalVersionWeights) > 0 {
			return Running{Busy: true}, nil // a gradual deploy is shifting traffic
		}
		// An alias may point at the unpublished version; then it behaves as if there were none.
		if aws.ToString(rev.alias.FunctionVersion) == "$LATEST" {
			rev.alias = nil
		} else {
			qualifier = rev.alias.Name
		}
	default:
		return Running{}, refusal("this function has several aliases, and we cannot tell which one your app uses. Add the setting to your infrastructure code instead.")
	}
	if rev.cfg, err = t.config(ctx, qualifier); err != nil {
		return Running{}, err
	}
	return Running{
		Env:     variables(rev.cfg.Environment),
		Version: CodeVersion(aws.ToString(rev.cfg.CodeSha256)),
		Busy:    rev.cfg.LastUpdateStatus == types.LastUpdateStatusInProgress,
		rev:     rev,
	}, nil
}

// sameApart reports whether two versions differ only in our settings.
func sameApart(a, b *lambda.GetFunctionConfigurationOutput) bool {
	layers := func(c *lambda.GetFunctionConfigurationOutput) (arns []string) {
		for _, l := range c.Layers {
			arns = append(arns, aws.ToString(l.Arn))
		}
		return arns
	}
	return aws.ToString(a.CodeSha256) == aws.ToString(b.CodeSha256) && a.Runtime == b.Runtime &&
		aws.ToString(a.Handler) == aws.ToString(b.Handler) && aws.ToString(a.Role) == aws.ToString(b.Role) &&
		aws.ToInt32(a.MemorySize) == aws.ToInt32(b.MemorySize) && aws.ToInt32(a.Timeout) == aws.ToInt32(b.Timeout) &&
		slices.Equal(layers(a), layers(b)) && sameSettings(variables(a.Environment), variables(b.Environment))
}

func (t lambdaTarget) Write(ctx context.Context, was Running, env map[string]string) error {
	rev := was.rev.(lambdaRev)
	latest := rev.cfg
	if rev.alias != nil {
		var err error
		if latest, err = t.config(ctx, nil); err != nil {
			return err
		}
		// Publishing would put unreleased work live. That is the customer's decision.
		if !sameApart(latest, rev.cfg) {
			return refusal("this function has changes that are not published yet. Publish them (or undo them) first, so we do not put them live by accident.")
		}
	}
	// Lambda replaces the whole set, so we send everything back with only ours
	// changed. RevisionId: refused if a deploy changed the function since.
	if _, err := t.api.UpdateFunctionConfiguration(ctx, &lambda.UpdateFunctionConfigurationInput{
		FunctionName: &t.name, RevisionId: latest.RevisionId, Environment: &types.Environment{Variables: env},
	}); err != nil || rev.alias == nil {
		return err
	}
	if err := waitFor(ctx, "the update", t.every, time.Minute, func() (bool, error) {
		got, err := t.config(ctx, nil)
		if err != nil {
			return false, err
		}
		latest = got
		if got.LastUpdateStatus == types.LastUpdateStatusFailed {
			return false, errors.New("AWS could not apply the new setting: " + aws.ToString(got.LastUpdateStatusReason))
		}
		return got.LastUpdateStatus != types.LastUpdateStatusInProgress, nil
	}); err != nil {
		return err
	}
	published, err := t.api.PublishVersion(ctx, &lambda.PublishVersionInput{
		FunctionName: &t.name, CodeSha256: latest.CodeSha256, RevisionId: latest.RevisionId, Description: aws.String("AI cost platform: AI address changed"),
	})
	if err != nil {
		return err
	}
	if err := waitFor(ctx, "the new version", t.every, time.Minute, func() (bool, error) {
		got, err := t.config(ctx, published.Version)
		if err != nil {
			return false, err
		}
		if got.State == types.StateFailed {
			return false, errors.New("AWS could not start the new version: " + aws.ToString(got.StateReason))
		}
		return got.State != types.StatePending, nil
	}); err != nil {
		return err
	}
	return t.point(ctx, rev.alias, published.Version)
}

// point moves the alias, unless someone else moved it since we read it.
func (t lambdaTarget) point(ctx context.Context, alias *types.AliasConfiguration, version *string) error {
	_, err := t.api.UpdateAlias(ctx, &lambda.UpdateAliasInput{FunctionName: &t.name, Name: alias.Name, FunctionVersion: version, RevisionId: alias.RevisionId})
	return err
}

func (t lambdaTarget) Others(ctx context.Context, was Running, proxyBase string) ([]Release, error) {
	rev := was.rev.(lambdaRev)
	if rev.alias == nil {
		return nil, refusal("your app calls this function directly, so AWS keeps no earlier version to go back to. Publish versions and call the function through an alias to be able to roll back here.")
	}
	live, _ := strconv.Atoi(aws.ToString(rev.alias.FunctionVersion))
	var all []Release
	var envs []map[string]string
	for p := lambda.NewListVersionsByFunctionPaginator(t.api, &lambda.ListVersionsByFunctionInput{FunctionName: &t.name}); p.HasMorePages(); {
		page, err := p.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, v := range page.Versions {
			if id := aws.ToString(v.Version); id != "$LATEST" && id != aws.ToString(rev.alias.FunctionVersion) {
				n, _ := strconv.Atoi(id)
				all = append(all, Release{ID: id, Version: CodeVersion(aws.ToString(v.CodeSha256)), When: aws.ToString(v.LastModified), Newer: n > live})
				envs = append(envs, variables(v.Environment))
			}
		}
	}
	// AWS lists the oldest first.
	slices.Reverse(all)
	slices.Reverse(envs)
	return releases(all, envs, was.Version, proxyBase), nil
}

func (t lambdaTarget) GoBack(ctx context.Context, was Running, id string) error {
	return t.point(ctx, was.rev.(lambdaRev).alias, &id)
}
