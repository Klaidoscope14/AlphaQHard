package main

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ecs"
	"github.com/aws/aws-sdk-go-v2/service/ecs/types"
)

// ecsAPI is the part of ECS we use (tests put a stand-in here).
type ecsAPI interface {
	DescribeServices(context.Context, *ecs.DescribeServicesInput, ...func(*ecs.Options)) (*ecs.DescribeServicesOutput, error)
	DescribeTaskDefinition(context.Context, *ecs.DescribeTaskDefinitionInput, ...func(*ecs.Options)) (*ecs.DescribeTaskDefinitionOutput, error)
	RegisterTaskDefinition(context.Context, *ecs.RegisterTaskDefinitionInput, ...func(*ecs.Options)) (*ecs.RegisterTaskDefinitionOutput, error)
	UpdateService(context.Context, *ecs.UpdateServiceInput, ...func(*ecs.Options)) (*ecs.UpdateServiceOutput, error)
	ListTaskDefinitions(context.Context, *ecs.ListTaskDefinitionsInput, ...func(*ecs.Options)) (*ecs.ListTaskDefinitionsOutput, error)
}

// ecsTarget is one ECS service. Its settings live in a task definition, which
// cannot be edited: a change is a new revision, and ECS replaces the
// containers gradually.
type ecsTarget struct {
	api              ecsAPI
	cluster, service string
}

type ecsRev struct {
	task *types.TaskDefinition
	tags []types.Tag
	arn  string
}

func containerEnv(c types.ContainerDefinition) map[string]string {
	env := make(map[string]string, len(c.Environment))
	for _, kv := range c.Environment {
		env[aws.ToString(kv.Name)] = aws.ToString(kv.Value)
	}
	return env
}

// settingNames includes secrets: only their names, which is all AWS gives us.
func settingNames(c types.ContainerDefinition) (names []string) {
	for _, kv := range c.Environment {
		names = append(names, aws.ToString(kv.Name))
	}
	for _, sec := range c.Secrets {
		names = append(names, aws.ToString(sec.Name))
	}
	return names
}

// aiContainers are the positions of the containers that call AI models; if
// none shows it, the main one.
func aiContainers(cs []types.ContainerDefinition) (at []int) {
	for i, c := range cs {
		if slices.ContainsFunc(settingNames(c), func(n string) bool { return n == ConnectedVar || slices.Contains(aiKeyNames, strings.ToUpper(n)) }) {
			at = append(at, i)
		}
	}
	if at == nil {
		for i, c := range cs {
			if c.Essential == nil || *c.Essential {
				return []int{i}
			}
		}
	}
	return at
}

var badLabel = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

// ImageVersion is a container image's release label: its tag, or the start of
// its digest. "latest" says nothing about the release, but is all there is.
func ImageVersion(image string) string {
	if _, digest, ok := strings.Cut(image, "@sha256:"); ok && len(digest) >= 7 {
		return "img-" + digest[:7]
	}
	name := image[strings.LastIndex(image, "/")+1:]
	if _, tag, ok := strings.Cut(name, ":"); ok && tag != "" {
		return badLabel.ReplaceAllString(tag, "-")
	}
	return "latest"
}

func (t ecsTarget) Read(ctx context.Context) (Running, error) {
	got, err := t.api.DescribeServices(ctx, &ecs.DescribeServicesInput{Cluster: &t.cluster, Services: []string{t.service}})
	if err != nil {
		return Running{}, err
	}
	if len(got.Services) == 0 || aws.ToString(got.Services[0].Status) != "ACTIVE" {
		return Running{}, errGone
	}
	svc := got.Services[0]
	if d := svc.DeploymentController; d != nil && d.Type != types.DeploymentControllerTypeEcs {
		return Running{}, refusal("this service is deployed by another tool (" + string(d.Type) + "). Add the setting to your infrastructure code instead.")
	}
	task, err := t.api.DescribeTaskDefinition(ctx, &ecs.DescribeTaskDefinitionInput{
		TaskDefinition: svc.TaskDefinition, Include: []types.TaskDefinitionField{types.TaskDefinitionFieldTags},
	})
	if err != nil {
		return Running{}, err
	}
	at := aiContainers(task.TaskDefinition.ContainerDefinitions)
	if len(at) == 0 {
		return Running{}, refusal("this service has no container we can change")
	}
	main := task.TaskDefinition.ContainerDefinitions[at[0]]
	busy := slices.ContainsFunc(svc.Deployments, func(d types.Deployment) bool { return d.RolloutState == types.DeploymentRolloutStateInProgress })
	return Running{
		Env: containerEnv(main), Version: ImageVersion(aws.ToString(main.Image)), Busy: busy,
		rev: ecsRev{task: task.TaskDefinition, tags: task.Tags, arn: aws.ToString(svc.TaskDefinition)},
	}, nil
}

// withEnv copies a task definition's containers, changing only our settings.
func withEnv(cs []types.ContainerDefinition, env map[string]string) ([]types.ContainerDefinition, error) {
	out := slices.Clone(cs)
	for _, i := range aiContainers(cs) {
		c := out[i]
		if slices.ContainsFunc(c.Secrets, func(s types.Secret) bool { return aws.ToString(s.Name) == BaseURLVar }) {
			return nil, refusal(BaseURLVar + " comes from a secret in this service. Change that secret's value instead.")
		}
		own := containerEnv(c)
		c.Environment = nil
		for _, k := range []string{BaseURLVar, OriginalVar, ConnectedVar} {
			delete(own, k)
			if v, ok := env[k]; ok {
				own[k] = v
			}
		}
		keys := make([]string, 0, len(own))
		for k := range own {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		for _, k := range keys {
			c.Environment = append(c.Environment, types.KeyValuePair{Name: aws.String(k), Value: aws.String(own[k])})
		}
		out[i] = c
	}
	return out, nil
}

func (t ecsTarget) Write(ctx context.Context, was Running, env map[string]string) error {
	rev := was.rev.(ecsRev)
	if was.Busy {
		return refusal("a deploy is in progress; try again when it is done")
	}
	containers, err := withEnv(rev.task.ContainerDefinitions, env)
	if err != nil {
		return err
	}
	d := rev.task
	in := &ecs.RegisterTaskDefinitionInput{
		ContainerDefinitions: containers, Family: d.Family, Cpu: d.Cpu, Memory: d.Memory, EnableFaultInjection: d.EnableFaultInjection,
		EphemeralStorage: d.EphemeralStorage, ExecutionRoleArn: d.ExecutionRoleArn, InferenceAccelerators: d.InferenceAccelerators,
		IpcMode: d.IpcMode, NetworkMode: d.NetworkMode, PidMode: d.PidMode, PlacementConstraints: d.PlacementConstraints,
		ProxyConfiguration: d.ProxyConfiguration, RequiresCompatibilities: d.RequiresCompatibilities, RuntimePlatform: d.RuntimePlatform,
		TaskRoleArn: d.TaskRoleArn, TrustedExecutionConfiguration: d.TrustedExecutionConfiguration, Volumes: d.Volumes,
	}
	if len(rev.tags) > 0 {
		in.Tags = rev.tags // an empty list is refused
	}
	made, err := t.api.RegisterTaskDefinition(ctx, in)
	if err != nil {
		return err
	}
	return t.use(ctx, rev, aws.ToString(made.TaskDefinition.TaskDefinitionArn))
}

// use moves the service to a revision, unless a deploy changed it since we
// looked. ECS has no "only if unchanged", so this looks again just before.
func (t ecsTarget) use(ctx context.Context, was ecsRev, arn string) error {
	now, err := t.Read(ctx)
	if err != nil {
		return err
	}
	if now.rev.(ecsRev).arn != was.arn || now.Busy {
		return refusal("a deploy changed this service just now; try again")
	}
	_, err = t.api.UpdateService(ctx, &ecs.UpdateServiceInput{Cluster: &t.cluster, Service: &t.service, TaskDefinition: &arn})
	return err
}

func (t ecsTarget) Others(ctx context.Context, was Running, proxyBase string) ([]Release, error) {
	rev := was.rev.(ecsRev)
	list, err := t.api.ListTaskDefinitions(ctx, &ecs.ListTaskDefinitionsInput{
		FamilyPrefix: rev.task.Family, Sort: types.SortOrderDesc, MaxResults: aws.Int32(20),
	})
	if err != nil {
		return nil, err
	}
	var all []Release
	var envs []map[string]string
	for _, arn := range list.TaskDefinitionArns {
		if arn == rev.arn {
			continue
		}
		got, err := t.api.DescribeTaskDefinition(ctx, &ecs.DescribeTaskDefinitionInput{TaskDefinition: &arn})
		if err != nil {
			return nil, err
		}
		at := aiContainers(got.TaskDefinition.ContainerDefinitions)
		if len(at) == 0 {
			continue
		}
		c := got.TaskDefinition.ContainerDefinitions[at[0]]
		when := ""
		if r := got.TaskDefinition.RegisteredAt; r != nil {
			when = r.UTC().Format(time.RFC3339)
		}
		all = append(all, Release{ID: arn, Version: ImageVersion(aws.ToString(c.Image)), When: when, Newer: got.TaskDefinition.Revision > rev.task.Revision})
		envs = append(envs, containerEnv(c))
	}
	return releases(all, envs, was.Version, proxyBase), nil
}

func (t ecsTarget) GoBack(ctx context.Context, was Running, id string) error {
	if was.Busy {
		return refusal("a deploy is in progress; try again when it is done")
	}
	return t.use(ctx, was.rev.(ecsRev), id)
}
