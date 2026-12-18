// Package customer holds the one-click stack a customer runs in their own AWS
// account. It creates:
//   - our proxy, as a Lambda function with a URL (answers stream back);
//   - a permission role our platform may borrow, only with this customer's
//     external ID, to find AI apps and change their AI address setting;
//   - a small bucket for sample requests (pre-launch cost checks, later).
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

// ProxyCodeDir is where scripts/build-lambdas.sh puts the proxy's Lambda build.
func ProxyCodeDir() string {
	if d := os.Getenv("PROXY_LAMBDA_DIR"); d != "" {
		return d
	}
	return "../target/lambda/proxy"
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
		Code:         awslambda.Code_FromAsset(jsii.String(ProxyCodeDir()), nil),
		MemorySize:   jsii.Number(256),
		// Requests can be held while the owner decides (up to MAX_HOLD_S), plus the answer.
		Timeout:  awscdk.Duration_Minutes(jsii.Number(6)),
		LogGroup: logs,
		Environment: &map[string]*string{
			"UPSTREAM_BASE_URL": upstream.ValueAsString(),
			"PROVIDER":          jsii.String("hive"),
			"INGEST_URL":        awscdk.Fn_Join(jsii.String(""), &[]*string{platformAPI.ValueAsString(), jsii.String("/v1/events")}),
			"RULES_URL":         awscdk.Fn_Join(jsii.String(""), &[]*string{platformAPI.ValueAsString(), jsii.String("/v1/rules")}),
			"AQ_API_KEY":        platformKey.ValueAsString(),
			"TENANT_ID":         tenant.ValueAsString(),
			"PROXY_SECRET":      proxySecret.ValueAsString(),
			"MAX_HOLD_S":        jsii.String("300"),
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
			"lambda:ListFunctions", "lambda:GetFunctionConfiguration",
			"iam:ListAttachedRolePolicies", "iam:ListRolePolicies", "iam:GetRolePolicy",
		),
		Resources: jsii.Strings("*"),
	}))
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Sid:       jsii.String("PointAppsAtProxy"),
		Actions:   jsii.Strings("lambda:UpdateFunctionConfiguration"),
		Resources: jsii.Strings("*"),
	}))
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Sid:       jsii.String("ReadThisStack"),
		Actions:   jsii.Strings("cloudformation:DescribeStacks"),
		Resources: &[]*string{stack.StackId()},
	}))
	role.AddToPolicy(awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
		Sid:       jsii.String("GpuAdvice"),
		Actions:   jsii.Strings("servicequotas:GetServiceQuota", "pricing:GetProducts"),
		Resources: jsii.Strings("*"),
	}))

	// --- sample requests bucket ---
	awss3.NewBucket(stack, jsii.String("Samples"), &awss3.BucketProps{
		Encryption:        awss3.BucketEncryption_S3_MANAGED,
		BlockPublicAccess: awss3.BlockPublicAccess_BLOCK_ALL(),
		EnforceSSL:        jsii.Bool(true),
		RemovalPolicy:     awscdk.RemovalPolicy_DESTROY,
		LifecycleRules:    &[]*awss3.LifecycleRule{{Expiration: awscdk.Duration_Days(jsii.Number(30))}},
	})

	// The function URL ends with "/"; apps use <url>s/<secret> as their base.
	awscdk.NewCfnOutput(stack, jsii.String("ProxyBaseUrl"), &awscdk.CfnOutputProps{
		Value:       awscdk.Fn_Join(jsii.String(""), &[]*string{url.Url(), jsii.String("s/"), proxySecret.ValueAsString()}),
		Description: jsii.String("Base address for apps (the Connect wizard adds the app name and version)"),
	})
	awscdk.NewCfnOutput(stack, jsii.String("ConnectorRoleArn"), &awscdk.CfnOutputProps{Value: role.RoleArn()})
	return stack
}
