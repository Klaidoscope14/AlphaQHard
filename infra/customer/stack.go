// Package customer holds the one-click stack a customer runs in their own AWS
// account. It creates:
//   - our proxy, as a Lambda function with a URL (answers stream back);
//   - a permission role our platform may borrow, only with this customer's
//     external ID, to find AI apps, change their AI address setting, and (when
//     an admin asks) go back to an earlier version;
//   - only if the customer says yes: permission to start one small GPU server (gpu.go).
//
// Apps point their OPENAI_BASE_URL at the ProxyBaseUrl output (the Connect
// wizard does this for them).
package customer

import (
	"os"

	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsiam"
	"github.com/aws/aws-cdk-go/awscdk/v2/awslambda"
	"github.com/aws/aws-cdk-go/awscdk/v2/awslogs"
	"github.com/aws/aws-cdk-go/awscdk/v2/awss3"
	"github.com/aws/constructs-go/constructs/v10"
	"github.com/aws/jsii-runtime-go"
)

// codeKey is where scripts/deploy.sh puts the proxy's code in CodeBucket. The
// stack runs in other people's accounts, so it cannot use our own CDK bucket.
// The name changes with the code (PROXY_CODE_KEY): CloudFormation looks only at
// the name, so a customer who updates their stack would otherwise keep the old code.
func codeKey() string {
	if k := os.Getenv("PROXY_CODE_KEY"); k != "" {
		return k
	}
	return "proxy/bootstrap.zip"
}

func param(stack awscdk.Stack, id, description string, noEcho bool, def *string) awscdk.CfnParameter {
	return awscdk.NewCfnParameter(stack, jsii.String(id), &awscdk.CfnParameterProps{
		Type:        jsii.String("String"),
		Description: jsii.String(description),
		NoEcho:      jsii.Bool(noEcho),
		Default:     def,
	})
}

// NewStack creates the customer stack.
func NewStack(scope constructs.Construct, id string, props *awscdk.StackProps) awscdk.Stack {
	stack := awscdk.NewStack(scope, &id, props)

	tenant := param(stack, "TenantId", "Your tenant id on our platform (filled in by the Connect wizard).", false, nil)
	externalID := param(stack, "ExternalId", "Secret that only our platform knows; required to use the role.", true, nil)
	platformAcc := param(stack, "PlatformAccountId", "Our AWS account id, which may borrow the role.", false, nil)
	platformAPI := param(stack, "PlatformApiUrl", "Our platform's API address (usage and rules).", false, nil)
	platformKey := param(stack, "PlatformApiKey", "Your own key: the proxy sends usage numbers and fetches your rules with it.", true, nil)
	proxySecret := param(stack, "ProxySecret", "Secret part of the proxy address, so strangers cannot use it.", true, nil)
	upstream := param(stack, "UpstreamBaseUrl", "Your AI provider's OpenAI-compatible base URL.", false,
		jsii.String("https://api-cdn.thehive.ai/api/v3"))
	provider := param(stack, "Provider", "Your AI provider's name, used to look up prices.", false, jsii.String("hive"))
	codeBucket := param(stack, "CodeBucket", "Our public bucket with the proxy's code (same region as this stack).", false, nil)
	maxWaiting := awscdk.NewCfnParameter(stack, jsii.String("MaxWaitingCalls"), &awscdk.CfnParameterProps{
		Type: jsii.String("Number"), Default: jsii.Number(5), MinValue: jsii.Number(1), MaxValue: jsii.Number(500),
		Description: jsii.String("Most calls of one app that may wait when its budget runs out; more are refused at once. Each keeps one Lambda copy busy, and AWS limits those for your whole account (10 in some new accounts)."),
	})

	// --- the proxy ---
	logs := awslogs.NewLogGroup(stack, jsii.String("ProxyLogs"), &awslogs.LogGroupProps{
		Retention:     awslogs.RetentionDays_ONE_WEEK,
		RemovalPolicy: awscdk.RemovalPolicy_DESTROY,
	})
	proxy := awslambda.NewFunction(stack, jsii.String("Proxy"), &awslambda.FunctionProps{
		FunctionName: awscdk.Fn_Join(jsii.String(""), &[]*string{jsii.String("aq-proxy-"), tenant.ValueAsString()}),
		Description:  jsii.String("AI cost platform proxy: forwards AI requests, counts usage, applies budget rules"),
		Runtime:      awslambda.Runtime_PROVIDED_AL2023(),
		Architecture: awslambda.Architecture_ARM_64(),
		Handler:      jsii.String("bootstrap"),
		Code:         awslambda.Code_FromBucketV2(awss3.Bucket_FromBucketName(stack, jsii.String("Code"), codeBucket.ValueAsString()), jsii.String(codeKey()), nil),
		MemorySize:   jsii.Number(256),
		// Requests can be held while the owner decides (up to MAX_HOLD_S), plus the answer.
		Timeout:  awscdk.Duration_Minutes(jsii.Number(6)),
		LogGroup: logs,
		Environment: &map[string]*string{
			"UPSTREAM_BASE_URL": upstream.ValueAsString(),
			"PROVIDER":          provider.ValueAsString(),
			"INGEST_URL":        awscdk.Fn_Join(jsii.String(""), &[]*string{platformAPI.ValueAsString(), jsii.String("/v1/events")}),
			"RULES_URL":         awscdk.Fn_Join(jsii.String(""), &[]*string{platformAPI.ValueAsString(), jsii.String("/v1/rules")}),
			"AQ_API_KEY":        platformKey.ValueAsString(),
			"TENANT_ID":         tenant.ValueAsString(),
			"PROXY_SECRET":      proxySecret.ValueAsString(),
			"MAX_HOLD_S":        jsii.String("300"),
			"MAX_WAITING":       maxWaiting.ValueAsString(),
			"RUST_LOG":          jsii.String("info"),
		},
	})
	url := proxy.AddFunctionUrl(&awslambda.FunctionUrlOptions{
		// Public address protected by the secret in its path (apps can't add headers without code changes).
		AuthType:   awslambda.FunctionUrlAuthType_NONE,
		InvokeMode: awslambda.InvokeMode_RESPONSE_STREAM,
	})

	// --- the role our platform borrows ---
	role := awsiam.NewRole(stack, jsii.String("ConnectorRole"), &awsiam.RoleProps{
		RoleName:    awscdk.Fn_Join(jsii.String(""), &[]*string{jsii.String("aq-connector-"), tenant.ValueAsString()}),
		Description: jsii.String("Lets the AI cost platform find AI apps and point them at the proxy"),
		AssumedBy: awsiam.NewAccountPrincipal(platformAcc.ValueAsString()).WithConditions(&map[string]interface{}{
			"StringEquals": map[string]interface{}{"sts:ExternalId": externalID.ValueAsString()},
		}),
		MaxSessionDuration: awscdk.Duration_Hours(jsii.Number(1)),
	})
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Sid: jsii.String("FindAiApps"),
		Actions: jsii.Strings(
			"lambda:ListFunctions", "lambda:GetFunctionConfiguration", "lambda:ListAliases", "lambda:ListVersionsByFunction",
			"ecs:ListClusters", "ecs:ListServices", "ecs:DescribeServices", "ecs:DescribeTaskDefinition", "ecs:ListTaskDefinitions",
			"iam:ListAttachedRolePolicies", "iam:ListRolePolicies", "iam:GetRolePolicy",
			// Which Kubernetes clusters there are. What runs in one we see only after
			// the customer lets this role into that cluster.
			"eks:ListClusters", "eks:DescribeCluster", "eks:ListAssociatedAccessPolicies",
		),
		Resources: jsii.Strings("*"),
	}))
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		// Change an app's AI address, or go back to an earlier version of it. A
		// Lambda alias and an ECS service need a new version for a new setting.
		// We cannot upload code to a function. But together with PassRole below,
		// a task definition could name any image, so whoever took over our platform
		// could start other containers here. docs/threat-model.md says so too.
		Sid: jsii.String("PointAppsAtProxyAndRollBack"),
		Actions: jsii.Strings(
			"lambda:UpdateFunctionConfiguration", "lambda:PublishVersion", "lambda:UpdateAlias",
			"ecs:RegisterTaskDefinition", "ecs:TagResource", "ecs:UpdateService",
		),
		Resources: jsii.Strings("*"),
	}))
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		// A new ECS revision keeps the roles the service already has; AWS asks
		// for this permission to hand them over, and only to ECS containers.
		Sid:        jsii.String("KeepContainerRoles"),
		Actions:    jsii.Strings("iam:PassRole"),
		Resources:  jsii.Strings("*"),
		Conditions: &map[string]interface{}{"StringEquals": map[string]interface{}{"iam:PassedToService": "ecs-tasks.amazonaws.com"}},
	}))
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Sid:       jsii.String("ReadThisStack"),
		Actions:   jsii.Strings("cloudformation:DescribeStacks"),
		Resources: &[]*string{stack.StackId()},
	}))
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Sid:       jsii.String("GpuAdvice"),
		Actions:   jsii.Strings("servicequotas:GetServiceQuota"),
		Resources: jsii.Strings("*"),
	}))

	allowGPU(stack, role)

	// The function URL ends with "/"; apps use <url>s/<secret> as their base.
	awscdk.NewCfnOutput(stack, jsii.String("ProxyBaseUrl"), &awscdk.CfnOutputProps{
		Value:       awscdk.Fn_Join(jsii.String(""), &[]*string{url.Url(), jsii.String("s/"), proxySecret.ValueAsString()}),
		Description: jsii.String("Base address for apps (the Connect wizard adds the app name and version)"),
	})
	awscdk.NewCfnOutput(stack, jsii.String("ConnectorRoleArn"), &awscdk.CfnOutputProps{Value: role.RoleArn()})
	return stack
}
