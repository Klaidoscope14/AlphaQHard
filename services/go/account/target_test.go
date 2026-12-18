package main

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"strconv"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ecs"
	ecstypes "github.com/aws/aws-sdk-go-v2/service/ecs/types"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/lambda/types"
)

var ctx = context.Background()

// --- a stand-in for Lambda: published versions are frozen, revision ids are checked ---

type fakeLambda struct {
	latest   types.FunctionConfiguration
	versions []types.FunctionConfiguration // index 0 = version 1
	aliases  []types.AliasConfiguration
	rev      int
	slow     int // reads that still say "in progress" after a change
}

func (f *fakeLambda) newRev() *string { f.rev++; return aws.String(strconv.Itoa(f.rev)) }

func clone(c types.FunctionConfiguration) types.FunctionConfiguration {
	if c.Environment != nil {
		c.Environment = &types.EnvironmentResponse{Variables: maps.Clone(c.Environment.Variables)}
	}
	return c
}

func (f *fakeLambda) deploy(sha string, env map[string]string) {
	f.latest = types.FunctionConfiguration{CodeSha256: &sha, RevisionId: f.newRev(), Environment: &types.EnvironmentResponse{Variables: env}}
}

func (f *fakeLambda) publish() string {
	v := clone(f.latest)
	v.Version = aws.String(strconv.Itoa(len(f.versions) + 1))
	f.versions = append(f.versions, v)
	return *v.Version
}

func (f *fakeLambda) alias(name, version string) {
	f.aliases = []types.AliasConfiguration{{Name: &name, FunctionVersion: &version, RevisionId: f.newRev()}}
}

func (f *fakeLambda) ListAliases(context.Context, *lambda.ListAliasesInput, ...func(*lambda.Options)) (*lambda.ListAliasesOutput, error) {
	return &lambda.ListAliasesOutput{Aliases: append([]types.AliasConfiguration(nil), f.aliases...)}, nil
}

func (f *fakeLambda) GetFunctionConfiguration(_ context.Context, in *lambda.GetFunctionConfigurationInput, _ ...func(*lambda.Options)) (*lambda.GetFunctionConfigurationOutput, error) {
	c := clone(f.latest)
	if q := aws.ToString(in.Qualifier); q != "" {
		for _, a := range f.aliases {
			if *a.Name == q {
				q = *a.FunctionVersion
			}
		}
		n, err := strconv.Atoi(q)
		if err != nil || n > len(f.versions) {
			return nil, &types.ResourceNotFoundException{}
		}
		c = clone(f.versions[n-1])
	}
	out := &lambda.GetFunctionConfigurationOutput{CodeSha256: c.CodeSha256, RevisionId: c.RevisionId, Environment: c.Environment, Version: c.Version, MemorySize: c.MemorySize}
	if f.slow > 0 {
		f.slow--
		out.LastUpdateStatus = types.LastUpdateStatusInProgress
	}
	return out, nil
}

func (f *fakeLambda) UpdateFunctionConfiguration(_ context.Context, in *lambda.UpdateFunctionConfigurationInput, _ ...func(*lambda.Options)) (*lambda.UpdateFunctionConfigurationOutput, error) {
	if aws.ToString(in.RevisionId) != *f.latest.RevisionId {
		return nil, &types.PreconditionFailedException{}
	}
	f.latest.Environment = &types.EnvironmentResponse{Variables: maps.Clone(in.Environment.Variables)}
	f.latest.RevisionId = f.newRev()
	f.slow = 2
	return &lambda.UpdateFunctionConfigurationOutput{}, nil
}

func (f *fakeLambda) PublishVersion(_ context.Context, in *lambda.PublishVersionInput, _ ...func(*lambda.Options)) (*lambda.PublishVersionOutput, error) {
	if aws.ToString(in.RevisionId) != *f.latest.RevisionId {
		return nil, &types.PreconditionFailedException{}
	}
	return &lambda.PublishVersionOutput{Version: aws.String(f.publish())}, nil
}

func (f *fakeLambda) UpdateAlias(_ context.Context, in *lambda.UpdateAliasInput, _ ...func(*lambda.Options)) (*lambda.UpdateAliasOutput, error) {
	if aws.ToString(in.RevisionId) != *f.aliases[0].RevisionId {
		return nil, &types.PreconditionFailedException{}
	}
	f.alias(*in.Name, *in.FunctionVersion)
	return &lambda.UpdateAliasOutput{}, nil
}

func (f *fakeLambda) ListVersionsByFunction(context.Context, *lambda.ListVersionsByFunctionInput, ...func(*lambda.Options)) (*lambda.ListVersionsByFunctionOutput, error) {
	latest := clone(f.latest)
	latest.Version = aws.String("$LATEST")
	return &lambda.ListVersionsByFunctionOutput{Versions: append([]types.FunctionConfiguration{latest}, f.versions...)}, nil
}

const sha3 = "ABCDEF5vcIGSo7TF1uf4CRorPE1eb3CBkqO0xdbn+Ak="

func connectApp(t *testing.T, tg target, app string) {
	t.Helper()
	was, err := tg.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := tg.Write(ctx, was, ConnectEnv(was.Env, px, app, was.Version)); err != nil {
		t.Fatal(err)
	}
}

func status(t *testing.T, tg target, app string) string {
	t.Helper()
	now, err := tg.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	return CheckDrift(now.Env, px, app, now.Version)
}

func TestFunctionBehindAnAliasIsReallyConnected(t *testing.T) {
	f := &fakeLambda{}
	f.deploy(sha1, map[string]string{"K": "v"})
	f.alias("live", f.publish())
	tg := lambdaTarget{api: f, name: "shop"}
	connectApp(t, tg, "shop")
	if live := *f.aliases[0].FunctionVersion; live != "2" {
		t.Fatalf("callers still use version %s, which has the old settings", live)
	}
	if f.versions[0].Environment.Variables[BaseURLVar] != "" || status(t, tg, "shop") != AppOK {
		t.Fatal("version 1 must not change, and the app must be connected")
	}
	// And disconnecting reaches callers too.
	was, _ := tg.Read(ctx)
	f.slow = 0
	if err := tg.Write(ctx, was, DisconnectEnv(was.Env)); err != nil {
		t.Fatal(err)
	}
	if status(t, tg, "shop") != AppDisconnected {
		t.Fatal("still connected")
	}
}

func TestUnpublishedWorkIsNeverPutLive(t *testing.T) {
	f := &fakeLambda{}
	f.deploy(sha1, map[string]string{"K": "v"})
	f.alias("live", f.publish())
	f.deploy(sha2, map[string]string{"K": "v"}) // new code, not published
	tg := lambdaTarget{api: f, name: "shop"}
	was, _ := tg.Read(ctx)
	var why refusal
	if err := tg.Write(ctx, was, ConnectEnv(was.Env, px, "shop", "v")); !errors.As(err, &why) {
		t.Fatalf("got %v", err)
	}
	if len(f.versions) != 1 || *f.aliases[0].FunctionVersion != "1" || f.latest.Environment.Variables[BaseURLVar] != "" {
		t.Fatal("something was changed")
	}
}

func TestLambdaRollbackOffersOnlyConnectedVersions(t *testing.T) {
	f := &fakeLambda{}
	f.deploy(sha3, map[string]string{"K": "v"})
	f.alias("live", f.publish()) // 1: before we were connected
	tg := lambdaTarget{api: f, name: "shop"}
	connectApp(t, tg, "shop") // 2: the same code, connected
	f.slow = 0
	connected := maps.Clone(f.latest.Environment.Variables)
	for _, sha := range []string{sha1, sha2} { // 3 and 4: the customer keeps our setting and deploys
		f.deploy(sha, ConnectEnv(connected, px, "shop", CodeVersion(sha)))
		f.alias("live", f.publish())
	}
	now, others, err := choices(ctx, tg, px)
	if err != nil || len(others) != 2 || others[0].Version != "v-1a2b3c4" || others[1].ID != "2" {
		t.Fatalf("%v %+v", err, others)
	}
	if err := tg.GoBack(ctx, now, others[0].ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := tg.Read(ctx); got.Version != "v-1a2b3c4" || status(t, tg, "shop") != AppOK {
		t.Fatal("not on the old version, or not connected there")
	}
	// The newer one is offered too, marked as such.
	if _, others, _ = choices(ctx, tg, px); !others[0].Newer || others[1].Newer {
		t.Fatalf("%+v", others)
	}
	// Someone else moved the alias in the meantime: do not overwrite it.
	f.alias("live", "4")
	if tg.GoBack(ctx, now, "2") == nil {
		t.Fatal("overwrote a newer deploy")
	}
}

func TestDirectFunctionCannotRollBackAndSeveralAliasesAreRefused(t *testing.T) {
	f := &fakeLambda{}
	f.deploy(sha1, nil)
	var why refusal
	if _, _, err := choices(ctx, lambdaTarget{api: f, name: "shop"}, px); !errors.As(err, &why) {
		t.Fatal(err)
	}
	connectApp(t, lambdaTarget{api: f, name: "shop"}, "shop")
	if len(f.versions) != 0 {
		t.Fatal("nothing to publish without an alias")
	}
	f.aliases = make([]types.AliasConfiguration, 2)
	if _, err := (lambdaTarget{api: f, name: "shop"}).Read(ctx); !errors.As(err, &why) {
		t.Fatal(err)
	}
}

// --- a stand-in for ECS: task definitions cannot be edited ---

type fakeECS struct {
	tasks []ecstypes.TaskDefinition // index 0 = revision 1
	live  string
	busy  bool
	by    ecstypes.DeploymentControllerType
}

func (f *fakeECS) deploy(cs ...ecstypes.ContainerDefinition) {
	out, _ := f.RegisterTaskDefinition(ctx, &ecs.RegisterTaskDefinitionInput{Family: aws.String("shop"), ContainerDefinitions: cs, Cpu: aws.String("256")})
	f.live = *out.TaskDefinition.TaskDefinitionArn
}

func (f *fakeECS) DescribeServices(context.Context, *ecs.DescribeServicesInput, ...func(*ecs.Options)) (*ecs.DescribeServicesOutput, error) {
	svc := ecstypes.Service{Status: aws.String("ACTIVE"), TaskDefinition: aws.String(f.live)}
	if f.by != "" {
		svc.DeploymentController = &ecstypes.DeploymentController{Type: f.by}
	}
	if f.busy {
		svc.Deployments = []ecstypes.Deployment{{RolloutState: ecstypes.DeploymentRolloutStateInProgress}}
	}
	return &ecs.DescribeServicesOutput{Services: []ecstypes.Service{svc}}, nil
}

func (f *fakeECS) DescribeTaskDefinition(_ context.Context, in *ecs.DescribeTaskDefinitionInput, _ ...func(*ecs.Options)) (*ecs.DescribeTaskDefinitionOutput, error) {
	for i := range f.tasks {
		if *f.tasks[i].TaskDefinitionArn == *in.TaskDefinition {
			t := f.tasks[i]
			return &ecs.DescribeTaskDefinitionOutput{TaskDefinition: &t}, nil
		}
	}
	return nil, errors.New("no such task definition")
}

func (f *fakeECS) RegisterTaskDefinition(_ context.Context, in *ecs.RegisterTaskDefinitionInput, _ ...func(*ecs.Options)) (*ecs.RegisterTaskDefinitionOutput, error) {
	n := int32(len(f.tasks) + 1)
	t := ecstypes.TaskDefinition{Family: in.Family, ContainerDefinitions: in.ContainerDefinitions, Cpu: in.Cpu, Revision: n, TaskDefinitionArn: aws.String(fmt.Sprint("arn:shop:", n))}
	f.tasks = append(f.tasks, t)
	return &ecs.RegisterTaskDefinitionOutput{TaskDefinition: &t}, nil
}

func (f *fakeECS) UpdateService(_ context.Context, in *ecs.UpdateServiceInput, _ ...func(*ecs.Options)) (*ecs.UpdateServiceOutput, error) {
	f.live = *in.TaskDefinition
	return &ecs.UpdateServiceOutput{}, nil
}

func (f *fakeECS) ListTaskDefinitions(context.Context, *ecs.ListTaskDefinitionsInput, ...func(*ecs.Options)) (*ecs.ListTaskDefinitionsOutput, error) {
	var arns []string
	for i := len(f.tasks) - 1; i >= 0; i-- {
		arns = append(arns, *f.tasks[i].TaskDefinitionArn)
	}
	return &ecs.ListTaskDefinitionsOutput{TaskDefinitionArns: arns}, nil
}

func container(image string, env map[string]string, secrets ...string) ecstypes.ContainerDefinition {
	c := ecstypes.ContainerDefinition{Image: &image, Name: aws.String("c")}
	for k, v := range env {
		c.Environment = append(c.Environment, ecstypes.KeyValuePair{Name: &k, Value: &v})
	}
	for _, s := range secrets {
		c.Secrets = append(c.Secrets, ecstypes.Secret{Name: &s, ValueFrom: aws.String("arn:secret")})
	}
	return c
}

func TestECSServiceConnectsOnlyItsAIContainer(t *testing.T) {
	f := &fakeECS{}
	f.deploy(container("logs/agent:3", map[string]string{"A": "1"}), container("me/shop:2.4.0", map[string]string{"K": "v"}, "OPENAI_API_KEY"))
	tg := ecsTarget{api: f, cluster: "main", service: "shop"}
	connectApp(t, tg, "shop")
	if f.live != "arn:shop:2" || status(t, tg, "shop") != AppOK {
		t.Fatal("not connected")
	}
	now := f.tasks[1]
	if len(now.ContainerDefinitions[0].Environment) != 1 || aws.ToString(now.Cpu) != "256" || len(now.ContainerDefinitions[1].Secrets) != 1 {
		t.Fatalf("something else changed: %+v", now)
	}
	got := containerEnv(now.ContainerDefinitions[1])
	if got["K"] != "v" || got[BaseURLVar] != px+"/a/shop/2.4.0/v1" {
		t.Fatalf("%v", got)
	}
	if len(f.tasks[0].ContainerDefinitions[1].Environment) != 1 {
		t.Fatal("the old revision was edited")
	}
	was, _ := tg.Read(ctx)
	if err := tg.Write(ctx, was, DisconnectEnv(was.Env)); err != nil || status(t, tg, "shop") != AppDisconnected {
		t.Fatal("not disconnected", err)
	}
}

func TestECSRollback(t *testing.T) {
	f := &fakeECS{}
	tg := ecsTarget{api: f, cluster: "main", service: "shop"}
	f.deploy(container("me/shop:1", map[string]string{"HIVE_API_KEY": "x"})) // never connected
	f.deploy(container("me/shop:2", map[string]string{"HIVE_API_KEY": "x"}))
	connectApp(t, tg, "shop")
	f.deploy(container("me/shop:3", map[string]string{"HIVE_API_KEY": "x"}))
	connectApp(t, tg, "shop")
	now, others, err := choices(ctx, tg, px)
	if err != nil || len(others) != 1 || others[0].Version != "2" || others[0].Newer {
		t.Fatalf("%v %+v", err, others)
	}
	if err := tg.GoBack(ctx, now, others[0].ID); err != nil || status(t, tg, "shop") != AppOK {
		t.Fatal(err)
	}
	if tg.GoBack(ctx, now, others[0].ID) == nil {
		t.Fatal("acted on an old picture of the service")
	}
	f.busy = true
	if _, _, err := choices(ctx, tg, px); err == nil {
		t.Fatal("offered a rollback during a deploy")
	}
}

func TestECSRefusesWhatItCannotDoSafely(t *testing.T) {
	var why refusal
	f := &fakeECS{by: ecstypes.DeploymentControllerTypeCodeDeploy}
	f.deploy(container("me/shop:1", nil))
	tg := ecsTarget{api: f, cluster: "main", service: "shop"}
	if _, err := tg.Read(ctx); !errors.As(err, &why) {
		t.Fatal(err)
	}
	f.by = ""
	f.deploy(container("me/shop:1", nil, BaseURLVar))
	was, _ := tg.Read(ctx)
	if err := tg.Write(ctx, was, ConnectEnv(was.Env, px, "shop", "1")); !errors.As(err, &why) || !strings.Contains(string(why), "secret") {
		t.Fatal(err)
	}
}

func TestLabels(t *testing.T) {
	for image, want := range map[string]string{
		"me/shop:2.4.0": "2.4.0", "reg.io:5000/me/shop": "latest", "shop": "latest", "x/y@sha256:0123456789ab": "img-0123456", "reg.io:5000/a/b:rel#7": "rel-7",
	} {
		if got := ImageVersion(image); got != want {
			t.Errorf("%s: %s, want %s", image, got, want)
		}
	}
	if Label("ecs:main/shop") != "shop" || Label("gift-shop") != "gift-shop" || kindOf("ecs:main/shop") != "ECS service" {
		t.Fatal("labels")
	}
}
