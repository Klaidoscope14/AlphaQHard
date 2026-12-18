// Package platform holds our own platform's infrastructure (our AWS account, Mumbai).
//
//	API Gateway (HTTP API) ── VPC link ──► ECS Fargate services (ARM64), found through Cloud Map
//	  POST /v1/events  → ingestion          GET /v1/rules, /v1/state, POST /v1/held → limit
//	  GET  /v1/costs…  → cost               everything else          → dashboard
//	DynamoDB tables (+ stream) · Secrets Manager · AgentCore Runtime (root-cause agent)
//
// Cost notes: public subnets and no NAT gateway (tasks get public IPs and a
// locked security group); one small ARM64 task per service; pay-per-request tables.
package platform

import (
	"fmt"
	"strings"

	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsapigatewayv2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsapigatewayv2integrations"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsbedrockagentcore"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsdynamodb"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsec2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsecrassets"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsecs"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsiam"
	"github.com/aws/aws-cdk-go/awscdk/v2/awslogs"
	"github.com/aws/aws-cdk-go/awscdk/v2/awss3"
	"github.com/aws/aws-cdk-go/awscdk/v2/awssecretsmanager"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsservicediscovery"
	"github.com/aws/aws-cdk-go/awscdk/v2/interfaces/interfacesawsec2"
	"github.com/aws/constructs-go/constructs/v10"
	"github.com/aws/jsii-runtime-go"
)

const (
	namespace = "aq.local"
	hiveBase  = "https://api-cdn.thehive.ai/api/v3"
	tenants   = "dev"
)

// Tables, all keyed by pk (tenant) + sk.
var tableNames = []string{
	"usage_events", "cost_by_minute", "budgets", "limit_state", "decisions",
	"alerts", "detection_state", "detection_settings", "connections",
}

type service struct {
	name   string
	port   int // 0 = no inbound traffic
	cpu    float64
	memMiB float64
	image  awsecs.ContainerImage
	cmd    []string
	env    map[string]string
	tables []string
	stream bool // reads the usage_events stream
	extra  []awsiam.PolicyStatement
}

func url(name string, port int) string { return fmt.Sprintf("http://%s.%s:%d", name, namespace, port) }

// NewStack creates the platform stack.
func NewStack(scope constructs.Construct, id string, props *awscdk.StackProps) awscdk.Stack {
	stack := awscdk.NewStack(scope, &id, props)

	hiveParam := awscdk.NewCfnParameter(stack, jsii.String("HiveApiKey"), &awscdk.CfnParameterProps{
		Type: jsii.String("String"), NoEcho: jsii.Bool(true),
		Description: jsii.String("Key the root-cause agent uses for its own AI calls"),
	})

	// --- secrets ---
	apiKey := awssecretsmanager.NewSecret(stack, jsii.String("InternalApiKey"), &awssecretsmanager.SecretProps{
		Description: jsii.String("Key our services and customer proxies use to call the platform"),
		GenerateSecretString: &awssecretsmanager.SecretStringGenerator{
			ExcludePunctuation: jsii.Bool(true), PasswordLength: jsii.Number(40),
		},
	})
	hiveKey := awssecretsmanager.NewSecret(stack, jsii.String("HiveKey"), &awssecretsmanager.SecretProps{
		Description:       jsii.String("AI provider key for the root-cause agent"),
		SecretStringValue: awscdk.SecretValue_CfnParameter(hiveParam),
	})

	// --- tables ---
	tables := map[string]awsdynamodb.Table{}
	for _, name := range tableNames {
		props := &awsdynamodb.TableProps{
			TableName:     jsii.String(name),
			PartitionKey:  &awsdynamodb.Attribute{Name: jsii.String("pk"), Type: awsdynamodb.AttributeType_STRING},
			SortKey:       &awsdynamodb.Attribute{Name: jsii.String("sk"), Type: awsdynamodb.AttributeType_STRING},
			BillingMode:   awsdynamodb.BillingMode_PAY_PER_REQUEST,
			RemovalPolicy: awscdk.RemovalPolicy_DESTROY,
		}
		if name == "usage_events" {
			props.Stream = awsdynamodb.StreamViewType_NEW_IMAGE
		}
		tables[name] = awsdynamodb.NewTable(stack, jsii.String("Table_"+name), props)
	}

	// --- network: public subnets only, no NAT gateway ---
	vpc := awsec2.NewVpc(stack, jsii.String("Vpc"), &awsec2.VpcProps{
		MaxAzs:      jsii.Number(2),
		NatGateways: jsii.Number(0),
		SubnetConfiguration: &[]*awsec2.SubnetConfiguration{{
			Name: jsii.String("public"), SubnetType: awsec2.SubnetType_PUBLIC, CidrMask: jsii.Number(24),
		}},
	})
	sg := awsec2.NewSecurityGroup(stack, jsii.String("ServicesSg"), &awsec2.SecurityGroupProps{
		Vpc: vpc, AllowAllOutbound: jsii.Bool(true),
		Description: jsii.String("Platform services: reachable only from each other and the API Gateway VPC link"),
	})
	sg.AddIngressRule(sg, awsec2.Port_AllTcp(), jsii.String("services and VPC link"), nil)

	cluster := awsecs.NewCluster(stack, jsii.String("Cluster"), &awsecs.ClusterProps{Vpc: vpc})
	ns := awsservicediscovery.NewPrivateDnsNamespace(stack, jsii.String("Namespace"), &awsservicediscovery.PrivateDnsNamespaceProps{
		Name: jsii.String(namespace), Vpc: vpc,
	})

	// --- images (built with Docker or Finch: CDK_DOCKER=finch) ---
	image := func(id, file string, args map[string]string) awsecrassets.DockerImageAsset {
		buildArgs := map[string]*string{}
		for k, v := range args {
			buildArgs[k] = jsii.String(v)
		}
		return awsecrassets.NewDockerImageAsset(stack, jsii.String(id), &awsecrassets.DockerImageAssetProps{
			Directory: jsii.String(".."),
			File:      jsii.String(file),
			BuildArgs: &buildArgs,
			Platform:  awsecrassets.Platform_LINUX_ARM64(),
		})
	}
	fromAsset := func(a awsecrassets.DockerImageAsset) awsecs.ContainerImage {
		return awsecs.ContainerImage_FromDockerImageAsset(a)
	}
	rustImg := func(bin string) awsecs.ContainerImage {
		return fromAsset(image("Img_"+bin, "docker/rust.Dockerfile", map[string]string{"BIN": bin}))
	}
	goImg := func(svc string) awsecs.ContainerImage {
		return fromAsset(image("Img_"+svc, "docker/go.Dockerfile", map[string]string{"SERVICE": svc}))
	}
	aiAsset := image("Img_ai", "docker/ai.Dockerfile", nil)
	aiImg := fromAsset(aiAsset)

	// --- API Gateway (public) ---
	httpAPI := awsapigatewayv2.NewHttpApi(stack, jsii.String("Api"), &awsapigatewayv2.HttpApiProps{
		Description: jsii.String("AI cost platform: dashboard and the API proxies call"),
	})
	apiURL := strings.TrimSuffix(*httpAPI.ApiEndpoint(), "/") // a token; resolved at deploy time
	vpcLink := awsapigatewayv2.NewVpcLink(stack, jsii.String("VpcLink"), &awsapigatewayv2.VpcLinkProps{
		Vpc: vpc, Subnets: &awsec2.SubnetSelection{SubnetType: awsec2.SubnetType_PUBLIC},
		SecurityGroups: &[]interfacesawsec2.ISecurityGroupRef{sg},
	})

	// --- templates bucket (the customer stack, for the one-click link) ---
	templates := awss3.NewBucket(stack, jsii.String("Templates"), &awss3.BucketProps{
		Encryption:        awss3.BucketEncryption_S3_MANAGED,
		BlockPublicAccess: awss3.BlockPublicAccess_BLOCK_ALL(),
		EnforceSSL:        jsii.Bool(true),
		RemovalPolicy:     awscdk.RemovalPolicy_DESTROY,
		AutoDeleteObjects: jsii.Bool(true),
	})
	templateURL := fmt.Sprintf("https://%s.s3.%s.amazonaws.com/customer-stack.json", *templates.BucketName(), *stack.Region())

	// --- the root-cause agent on Bedrock AgentCore Runtime ---
	agentRole := awsiam.NewRole(stack, jsii.String("AgentRuntimeRole"), &awsiam.RoleProps{
		AssumedBy:   awsiam.NewServicePrincipal(jsii.String("bedrock-agentcore.amazonaws.com"), nil),
		Description: jsii.String("Runs the root-cause agent container"),
	})
	aiAsset.Repository().GrantPull(agentRole)
	agentRole.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Actions:   jsii.Strings("logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"),
		Resources: jsii.Strings(fmt.Sprintf("arn:aws:logs:%s:%s:log-group:/aws/bedrock-agentcore/*", *stack.Region(), *stack.Account())),
	}))
	agentRole.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Actions: jsii.Strings("ecr:GetAuthorizationToken"), Resources: jsii.Strings("*"),
	}))
	agent := awsbedrockagentcore.NewCfnRuntime(stack, jsii.String("RcaAgent"), &awsbedrockagentcore.CfnRuntimeProps{
		AgentRuntimeName: jsii.String("aq_rca_agent"),
		Description:      jsii.String("Investigates why AI spend changed"),
		RoleArn:          agentRole.RoleArn(),
		AgentRuntimeArtifact: &awsbedrockagentcore.CfnRuntime_AgentRuntimeArtifactProperty{
			ContainerConfiguration: &awsbedrockagentcore.CfnRuntime_ContainerConfigurationProperty{ContainerUri: aiAsset.ImageUri()},
		},
		NetworkConfiguration:  &awsbedrockagentcore.CfnRuntime_NetworkConfigurationProperty{NetworkMode: jsii.String("PUBLIC")},
		ProtocolConfiguration: jsii.String("HTTP"),
		// The agent reads cost data through the public API with the internal key.
		EnvironmentVariables: &map[string]*string{
			"COST_URL":     jsii.String(apiURL),
			"LIMIT_URL":    jsii.String(apiURL),
			"NOTIFY_URL":   jsii.String(apiURL),
			"AQ_API_KEY":   apiKey.SecretValue().UnsafeUnwrap(), // CloudFormation dynamic reference, not plain text
			"HIVE_API_KEY": hiveKey.SecretValue().UnsafeUnwrap(),
			"PROXY_URL":    jsii.String(hiveBase),
			"AI_HOST":      jsii.String("0.0.0.0"),
			"AI_PORT":      jsii.String("8080"),
		},
	})
	agentArn := agent.AttrAgentRuntimeArn()

	// --- services ---
	services := []service{
		{name: "ingestion", port: 8081, cpu: 256, memMiB: 512, image: rustImg("ingestion"), tables: []string{"usage_events"},
			env: map[string]string{"INGEST_LISTEN": "0.0.0.0:8081"}},
		{name: "cost", port: 8082, cpu: 256, memMiB: 512, image: rustImg("cost"), tables: []string{"usage_events", "cost_by_minute"}, stream: true,
			env: map[string]string{"COST_LISTEN": "0.0.0.0:8082"}},
		{name: "limit", port: 8083, cpu: 256, memMiB: 512, image: rustImg("limit"), tables: []string{"budgets", "limit_state"},
			env: map[string]string{"LIMIT_LISTEN": "0.0.0.0:8083", "COST_URL": url("cost", 8082), "CONTROL_URL": url("control", 8084), "NOTIFY_URL": url("notification", 8085)}},
		{name: "control", port: 8084, cpu: 256, memMiB: 512, image: goImg("control"), tables: []string{"decisions"},
			env: map[string]string{"CONTROL_LISTEN": "0.0.0.0:8084", "LIMIT_URL": url("limit", 8083), "NOTIFY_URL": url("notification", 8085)}},
		{name: "notification", port: 8085, cpu: 256, memMiB: 512, image: goImg("notification"), tables: []string{"alerts"},
			env: map[string]string{"NOTIFY_LISTEN": "0.0.0.0:8085"}},
		{name: "optimisation", port: 8087, cpu: 256, memMiB: 512, image: goImg("optimisation"),
			env: map[string]string{"OPTIMISE_LISTEN": "0.0.0.0:8087", "COST_URL": url("cost", 8082)},
			extra: []awsiam.PolicyStatement{awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
				Actions: jsii.Strings("pricing:GetProducts", "servicequotas:GetServiceQuota"), Resources: jsii.Strings("*"),
			})}},
		{name: "account", port: 8088, cpu: 256, memMiB: 512, image: goImg("account"), tables: []string{"connections"},
			env: map[string]string{"ACCOUNT_LISTEN": "0.0.0.0:8088", "PLATFORM_ACCOUNT_ID": *stack.Account(), "PLATFORM_API_URL": apiURL,
				"CUSTOMER_TEMPLATE_URL": templateURL, "UPSTREAM_BASE_URL": hiveBase},
			extra: []awsiam.PolicyStatement{awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
				// Only roles made by our customer stack, and only with the customer's external ID.
				Actions: jsii.Strings("sts:AssumeRole"), Resources: jsii.Strings("arn:aws:iam::*:role/aq-connector-*"),
			})}},
		{name: "ai", port: 8086, cpu: 256, memMiB: 1024, image: aiImg, cmd: []string{"serve"}, tables: []string{"detection_state", "detection_settings"},
			env: map[string]string{"AI_PORT": "8086", "COST_URL": url("cost", 8082), "LIMIT_URL": url("limit", 8083), "NOTIFY_URL": url("notification", 8085), "PROXY_URL": hiveBase}},
		{name: "detector", cpu: 256, memMiB: 1024, image: aiImg, cmd: []string{"detect"}, tables: []string{"detection_state", "detection_settings"},
			env: map[string]string{"COST_URL": url("cost", 8082), "LIMIT_URL": url("limit", 8083), "NOTIFY_URL": url("notification", 8085), "PROXY_URL": hiveBase}},
		{name: "dashboard", port: 3000, cpu: 512, memMiB: 1024, image: fromAsset(image("Img_dashboard", "docker/dashboard.Dockerfile", nil)),
			env: map[string]string{"COST_API_URL": url("cost", 8082), "LIMIT_API_URL": url("limit", 8083), "CONTROL_API_URL": url("control", 8084),
				"NOTIFY_API_URL": url("notification", 8085), "AI_API_URL": url("ai", 8086), "OPTIMISE_API_URL": url("optimisation", 8087),
				"ACCOUNT_API_URL": url("account", 8088), "AGENTCORE_RUNTIME_ARN": *agentArn},
			extra: []awsiam.PolicyStatement{awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
				Actions:   jsii.Strings("bedrock-agentcore:InvokeAgentRuntime"),
				Resources: &[]*string{agentArn, jsii.String(*agentArn + "/*")},
			})}},
	}

	cloudMap := map[string]awsservicediscovery.IService{}
	for _, s := range services {
		task := awsecs.NewFargateTaskDefinition(stack, jsii.String("Task_"+s.name), &awsecs.FargateTaskDefinitionProps{
			Cpu: jsii.Number(s.cpu), MemoryLimitMiB: jsii.Number(s.memMiB),
			RuntimePlatform: &awsecs.RuntimePlatform{CpuArchitecture: awsecs.CpuArchitecture_ARM64(), OperatingSystemFamily: awsecs.OperatingSystemFamily_LINUX()},
		})
		env := map[string]*string{"AWS_REGION": stack.Region(), "TENANTS": jsii.String(tenants)}
		for k, v := range s.env {
			env[k] = jsii.String(v)
		}
		secrets := map[string]awsecs.Secret{"AQ_API_KEY": awsecs.Secret_FromSecretsManager(apiKey, nil)}
		if s.name == "ai" || s.name == "detector" {
			secrets["HIVE_API_KEY"] = awsecs.Secret_FromSecretsManager(hiveKey, nil)
		}
		var cmd *[]*string
		if len(s.cmd) > 0 {
			cmd = jsii.Strings(s.cmd...)
		}
		container := task.AddContainer(jsii.String(s.name), &awsecs.ContainerDefinitionOptions{
			Image:       s.image,
			Command:     cmd,
			Environment: &env,
			Secrets:     &secrets,
			Logging: awsecs.LogDrivers_AwsLogs(&awsecs.AwsLogDriverProps{
				StreamPrefix: jsii.String(s.name), LogRetention: awslogs.RetentionDays_ONE_WEEK,
			}),
		})
		if s.port > 0 {
			container.AddPortMappings(&awsecs.PortMapping{ContainerPort: jsii.Number(float64(s.port))})
		}
		for _, t := range s.tables {
			tables[t].GrantReadWriteData(task.TaskRole())
		}
		if s.stream {
			tables["usage_events"].GrantStreamRead(task.TaskRole())
		}
		for _, st := range s.extra {
			task.AddToTaskRolePolicy(st)
		}
		props := &awsecs.FargateServiceProps{
			Cluster: cluster, TaskDefinition: task, DesiredCount: jsii.Number(1),
			AssignPublicIp:    jsii.Bool(true), // no NAT gateway: tasks reach AWS and the AI provider directly
			VpcSubnets:        &awsec2.SubnetSelection{SubnetType: awsec2.SubnetType_PUBLIC},
			SecurityGroups:    &[]awsec2.ISecurityGroup{sg},
			CircuitBreaker:    &awsecs.DeploymentCircuitBreaker{Rollback: jsii.Bool(true)},
			MinHealthyPercent: jsii.Number(0), MaxHealthyPercent: jsii.Number(200),
		}
		if s.port > 0 {
			props.CloudMapOptions = &awsecs.CloudMapOptions{
				Name: jsii.String(s.name), CloudMapNamespace: ns,
				DnsRecordType: awsservicediscovery.DnsRecordType_SRV, ContainerPort: jsii.Number(float64(s.port)),
				DnsTtl: awscdk.Duration_Seconds(jsii.Number(10)),
			}
		}
		svc := awsecs.NewFargateService(stack, jsii.String("Svc_"+s.name), props)
		if s.port > 0 {
			cloudMap[s.name] = svc.CloudMapService()
		}
	}

	route := func(path string, method awsapigatewayv2.HttpMethod, target string) {
		httpAPI.AddRoutes(&awsapigatewayv2.AddRoutesOptions{
			Path:    jsii.String(path),
			Methods: &[]awsapigatewayv2.HttpMethod{method},
			Integration: awsapigatewayv2integrations.NewHttpServiceDiscoveryIntegration(
				jsii.String(fmt.Sprintf("To_%s_%s", target, strings.NewReplacer("/", "_", "{", "", "}", "", "+", "").Replace(path))),
				cloudMap[target], &awsapigatewayv2integrations.HttpServiceDiscoveryIntegrationProps{VpcLink: vpcLink}),
		})
	}
	// For customer proxies.
	route("/v1/events", awsapigatewayv2.HttpMethod_POST, "ingestion")
	route("/v1/rules", awsapigatewayv2.HttpMethod_GET, "limit")
	route("/v1/held", awsapigatewayv2.HttpMethod_POST, "limit")
	// For the root-cause agent on AgentCore (all need the internal key).
	for _, p := range []string{"/v1/costs", "/v1/series", "/v1/requests", "/v1/forecast"} {
		route(p, awsapigatewayv2.HttpMethod_GET, "cost")
	}
	route("/v1/state", awsapigatewayv2.HttpMethod_GET, "limit")
	// Everything else: the dashboard.
	route("/{proxy+}", awsapigatewayv2.HttpMethod_ANY, "dashboard")
	route("/", awsapigatewayv2.HttpMethod_ANY, "dashboard")

	awscdk.NewCfnOutput(stack, jsii.String("DashboardUrl"), &awscdk.CfnOutputProps{Value: jsii.String(apiURL)})
	awscdk.NewCfnOutput(stack, jsii.String("TemplatesBucket"), &awscdk.CfnOutputProps{Value: templates.BucketName()})
	awscdk.NewCfnOutput(stack, jsii.String("AgentRuntimeArn"), &awscdk.CfnOutputProps{Value: agentArn})
	awscdk.NewCfnOutput(stack, jsii.String("InternalApiKeySecret"), &awscdk.CfnOutputProps{Value: apiKey.SecretName()})
	return stack
}
