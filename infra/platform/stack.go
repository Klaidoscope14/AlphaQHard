// Package platform holds our own platform's infrastructure (our AWS account, Mumbai).
//
//	API Gateway (HTTP API) ── VPC link ──► internal load balancer ──► ECS Fargate services (ARM64)
//	  POST /v1/events  → ingestion          GET /v1/rules, /v1/state → limit
//	  GET  /v1/requests → cost              everything else          → dashboard
//	Cognito (sign-in) · DynamoDB tables (+ stream) · Secrets Manager
//	AgentCore Runtime (root-cause agent) · CloudWatch alarms → SNS email
//
// The load balancer also carries calls between services: one port per service,
// sent only to healthy copies.
//
// Cost notes: public subnets and no NAT gateway (tasks get public IPs and a
// locked security group); pay-per-request tables. `COPIES=1` halves the tasks
// for a demo.
package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsapigatewayv2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsapigatewayv2integrations"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsbedrockagentcore"
	"github.com/aws/aws-cdk-go/awscdk/v2/awscognito"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsdynamodb"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsec2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsecrassets"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsecs"
	"github.com/aws/aws-cdk-go/awscdk/v2/awselasticloadbalancingv2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsiam"
	"github.com/aws/aws-cdk-go/awscdk/v2/awslogs"
	"github.com/aws/aws-cdk-go/awscdk/v2/awss3"
	"github.com/aws/aws-cdk-go/awscdk/v2/awssecretsmanager"
	"github.com/aws/aws-cdk-go/awscdk/v2/interfaces/interfacesawsec2"
	"github.com/aws/constructs-go/constructs/v10"
	"github.com/aws/jsii-runtime-go"
)

const (
	hiveBase = "https://api-cdn.thehive.ai/api/v3"
	tenants  = "dev," + demoTenant
	// Made-up data for visitors without an account.
	demoTenant = "demo"
)

// Tables, all keyed by pk (tenant) + sk.
var tableNames = []string{
	"usage_events", "cost_by_minute", "budgets", "limit_state", "decisions",
	"alerts", "detection_state", "detection_settings", "connections", "api_keys", "leases",
	"loops", "cost_tests", "changes", "tenants", "prices", "channels",
}

var (
	// DynamoDB deletes rows here once their `ttl` passes.
	expiring = map[string]bool{"usage_events": true, "alerts": true, "decisions": true, "leases": true, "loops": true, "changes": true}
	// Restorable to any second of the last 35 days: people's choices, not recomputable.
	backedUp = map[string]bool{"budgets": true, "decisions": true, "connections": true, "api_keys": true, "changes": true, "tenants": true, "prices": true, "channels": true}
)

// Amazon Cognito allows only these class names and at most 3 KB.
const signInCSS = `.background-customizable { background-color: #f4f4f5; }
.banner-customizable { padding: 25px 0px 25px 0px; background-color: #0c0c0d; }
.label-customizable { font-weight: 400; color: #131315; }
.textDescription-customizable { padding-top: 10px; padding-bottom: 10px; display: block; font-size: 16px; color: #131315; }
.inputField-customizable { width: 100%; height: 44px; color: #131315; background-color: #ffffff; border: 1px solid #71717a; }
.inputField-customizable:focus { border-color: #131315; outline: 0; }
.submitButton-customizable { font-size: 16px; font-weight: bold; margin: 20px 0px 10px 0px; width: 100%; height: 44px; color: #0c0c0d; background-color: #ff5a1f; }
.submitButton-customizable:hover { color: #ededef; background-color: #0c0c0d; }
.errorMessage-customizable { margin: 5px; padding: 5px; font-size: 14px; width: 100%; background: #fef2f2; border: 1px solid #b91c1c; color: #b91c1c; box-sizing: border-box; }
.passwordCheck-valid-customizable { color: #047857; }
.passwordCheck-notValid-customizable { color: #b91c1c; }
.redirect-customizable { text-align: center; }`

type service struct {
	name   string
	port   int // 0 = no inbound traffic
	cpu    float64
	memMiB float64
	image  awsecs.ContainerImage
	cmd    []string
	env    map[string]string
	tables []string // may read and write
	reads  []string // may only read
	health []string // asks the running process if it is well
	copies int
	stream bool // reads the usage_events stream
	extra  []awsiam.PolicyStatement
}

// Copies of each key service. Jobs that must not run twice are guarded by
// leases and conditional writes, so any number is safe.
func copies() int {
	if n, err := strconv.Atoi(os.Getenv("COPIES")); err == nil && n >= 1 && n <= 10 {
		return n
	}
	return 2
}

// useAgentCore: AGENTCORE=0 leaves Bedrock AgentCore out, for AWS accounts whose
// limit for it is 0 (new accounts start that way).
func useAgentCore() bool { return os.Getenv("AGENTCORE") != "0" }

// SignInSuffix makes the address of the sign-in pages unique to our AWS account
// without showing the account's number.
func SignInSuffix(account string) string {
	sum := sha256.Sum256([]byte("alphaqhard:" + account))
	return hex.EncodeToString(sum[:])[:10]
}

// NewStack creates the platform stack.
func NewStack(scope constructs.Construct, id string, props *awscdk.StackProps) awscdk.Stack {
	stack := awscdk.NewStack(scope, &id, props)

	hiveParam := awscdk.NewCfnParameter(stack, jsii.String("HiveApiKey"), &awscdk.CfnParameterProps{
		Type: jsii.String("String"), NoEcho: jsii.Bool(true),
		Description: jsii.String("Key the root-cause agent uses for its own AI calls"),
	})

	alertEmail := awscdk.NewCfnParameter(stack, jsii.String("AlertEmail"), &awscdk.CfnParameterProps{
		Type: jsii.String("String"), AllowedPattern: jsii.String(".+@.+"),
		Description: jsii.String("Who gets an email when the platform itself has a problem"),
	})

	// --- secrets ---
	apiKey := awssecretsmanager.NewSecret(stack, jsii.String("InternalApiKey"), &awssecretsmanager.SecretProps{
		Description: jsii.String("Key our own services use to call each other (customers get their own keys)"),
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
		if expiring[name] {
			props.TimeToLiveAttribute = jsii.String("ttl")
		}
		if backedUp[name] {
			props.PointInTimeRecoverySpecification = &awsdynamodb.PointInTimeRecoverySpecification{PointInTimeRecoveryEnabled: jsii.Bool(true)}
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
	alb := awselasticloadbalancingv2.NewApplicationLoadBalancer(stack, jsii.String("Internal"), &awselasticloadbalancingv2.ApplicationLoadBalancerProps{
		Vpc: vpc, InternetFacing: jsii.Bool(false), SecurityGroup: sg,
		VpcSubnets:  &awsec2.SubnetSelection{SubnetType: awsec2.SubnetType_PUBLIC},
		IdleTimeout: awscdk.Duration_Seconds(jsii.Number(120)), // explanations take a while
	})
	url := func(_ string, port int) string { return fmt.Sprintf("http://%s:%d", *alb.LoadBalancerDnsName(), port) }

	// --- images (built with Docker or Finch: CDK_DOCKER=finch) ---
	// Each image is given only the files it is made from. An image is skipped when
	// those are unchanged, so a change on the website does not rebuild the rest.
	image := func(id, file string, args map[string]string, from ...string) awsecrassets.DockerImageAsset {
		only := []*string{jsii.String("*"), jsii.String("!" + file)}
		for _, f := range from {
			only = append(only, jsii.String("!"+f))
		}
		// Said again, because the lines above let back in what .dockerignore leaves out.
		for _, f := range []string{"node_modules", ".next", ".venv", "__pycache__", ".pytest_cache", ".env*", ".DS_Store", "*.log", "*.tsbuildinfo"} {
			only = append(only, jsii.String("**/"+f))
		}
		buildArgs := map[string]*string{}
		for k, v := range args {
			buildArgs[k] = jsii.String(v)
		}
		return awsecrassets.NewDockerImageAsset(stack, jsii.String(id), &awsecrassets.DockerImageAssetProps{
			Directory: jsii.String(".."),
			File:      jsii.String(file),
			BuildArgs: &buildArgs,
			Platform:  awsecrassets.Platform_LINUX_ARM64(),
			Exclude:   &only,
		})
	}
	fromAsset := func(a awsecrassets.DockerImageAsset) awsecs.ContainerImage {
		return awsecs.ContainerImage_FromDockerImageAsset(a)
	}
	rustImg := func(bin string) awsecs.ContainerImage {
		return fromAsset(image("Img_"+bin, "docker/rust.Dockerfile", map[string]string{"BIN": bin}, "Cargo.toml", "Cargo.lock", "crates", "proxy", "services/rust", "config"))
	}
	goImg := func(svc string) awsecs.ContainerImage {
		return fromAsset(image("Img_"+svc, "docker/go.Dockerfile", map[string]string{"SERVICE": svc}, "services/go/kit", "services/go/"+svc, "config"))
	}
	aiAsset := image("Img_ai", "docker/ai.Dockerfile", nil, "ai", "config")
	aiImg := fromAsset(aiAsset)

	// --- API Gateway (public) ---
	httpAPI := awsapigatewayv2.NewHttpApi(stack, jsii.String("Api"), &awsapigatewayv2.HttpApiProps{
		Description:        jsii.String("AI cost platform: dashboard and the API proxies call"),
		CreateDefaultStage: jsii.Bool(false),
	})
	stage := awsapigatewayv2.NewCfnStage(stack, jsii.String("Stage"), &awsapigatewayv2.CfnStageProps{
		ApiId: httpAPI.ApiId(), StageName: jsii.String("$default"), AutoDeploy: jsii.Bool(true),
		// Requests per second across everyone; protects the services and the bill.
		DefaultRouteSettings: &awsapigatewayv2.CfnStage_RouteSettingsProperty{
			ThrottlingRateLimit: jsii.Number(50), ThrottlingBurstLimit: jsii.Number(100), DetailedMetricsEnabled: jsii.Bool(true),
		},
	})
	apiURL := strings.TrimSuffix(*httpAPI.ApiEndpoint(), "/") // a token; resolved at deploy time
	vpcLink := awsapigatewayv2.NewVpcLink(stack, jsii.String("VpcLink"), &awsapigatewayv2.VpcLinkProps{
		Vpc: vpc, Subnets: &awsec2.SubnetSelection{SubnetType: awsec2.SubnetType_PUBLIC},
		SecurityGroups: &[]interfacesawsec2.ISecurityGroupRef{sg},
	})

	// --- sign-in (Cognito) ---
	users := awscognito.NewUserPool(stack, jsii.String("Users"), &awscognito.UserPoolProps{
		// Anyone may sign up. They confirm their email address, then get their own
		// workspace (services/go/account/signup.go). Nobody can choose a customer.
		SelfSignUpEnabled: jsii.Bool(true),
		SignInAliases:     &awscognito.SignInAliases{Email: jsii.Bool(true)},
		AutoVerify:        &awscognito.AutoVerifiedAttrs{Email: jsii.Bool(true)},
		// A new address counts only once it is confirmed; until then the old one stays.
		KeepOriginal: &awscognito.KeepOriginalAttrs{Email: jsii.Bool(true)},
		UserVerification: &awscognito.UserVerificationConfig{
			EmailStyle:   awscognito.VerificationEmailStyle_CODE,
			EmailSubject: jsii.String("Your Arthos code"),
			EmailBody:    jsii.String("Your code is {####}. Enter it on the page you came from. If you did not ask for it, you can ignore this email."),
		},
		UserInvitation: &awscognito.UserInvitationConfig{
			EmailSubject: jsii.String("You are invited to Arthos"),
			EmailBody: jsii.String("A teammate invited you to see what your AI apps cost.<br><br>Sign in at " + apiURL +
				"/auth/login with {username} and this temporary password: {####}<br><br>You choose your own password the first time. The temporary one works for 7 days."),
		},
		// Which customer someone belongs to. People cannot change it themselves.
		CustomAttributes: &map[string]awscognito.ICustomAttribute{
			"tenant": awscognito.NewStringAttribute(&awscognito.StringAttributeProps{Mutable: jsii.Bool(true), MinLen: jsii.Number(1), MaxLen: jsii.Number(64)}),
		},
		PasswordPolicy:  &awscognito.PasswordPolicy{MinLength: jsii.Number(12)},
		Mfa:             awscognito.Mfa_OPTIONAL,
		MfaSecondFactor: &awscognito.MfaSecondFactor{Otp: jsii.Bool(true), Sms: jsii.Bool(false)},
		AccountRecovery: awscognito.AccountRecovery_EMAIL_ONLY,
		RemovalPolicy:   awscdk.RemovalPolicy_DESTROY,
	})
	for name, what := range map[string]string{"admin": "May change budgets, stop apps and connect AWS", "viewer": "May look at everything, change nothing"} {
		awscognito.NewCfnUserPoolGroup(stack, jsii.String("Group_"+name), &awscognito.CfnUserPoolGroupProps{
			UserPoolId: users.UserPoolId(), GroupName: jsii.String(name), Description: jsii.String(what),
		})
	}
	// Sign-in page addresses must be unique across AWS: use part of the stack's own id.
	unique := awscdk.Fn_Select(jsii.Number(4), awscdk.Fn_Split(jsii.String("-"), awscdk.Fn_Select(jsii.Number(2),
		awscdk.Fn_Split(jsii.String("/"), stack.StackId(), nil)), nil))
	// Google needs to know the address before the first deploy, so derive it from
	// the AWS account when that is known (scripts/google-signin.sh prints it).
	if account := os.Getenv("CDK_DEFAULT_ACCOUNT"); account != "" {
		unique = jsii.String(SignInSuffix(account))
	}
	signIn := users.AddDomain(jsii.String("SignIn"), &awscognito.UserPoolDomainOptions{
		CognitoDomain: &awscognito.CognitoDomainOptions{DomainPrefix: awscdk.Fn_Join(jsii.String("-"), &[]*string{jsii.String("alphaqhard"), unique})},
	})
	// The sign-in, sign-up and forgotten-password pages, in our colours.
	awscognito.NewCfnUserPoolUICustomizationAttachment(stack, jsii.String("SignInLook"), &awscognito.CfnUserPoolUICustomizationAttachmentProps{
		UserPoolId: users.UserPoolId(), ClientId: jsii.String("ALL"), Css: jsii.String(signInCSS),
	}).Node().AddDependency(signIn)
	// "Continue with Google" on the same pages, if it is set up.
	ways := []awscognito.UserPoolClientIdentityProvider{awscognito.UserPoolClientIdentityProvider_COGNITO()}
	var google awscognito.UserPoolIdentityProviderGoogle
	if id := os.Getenv("GOOGLE_CLIENT_ID"); id != "" {
		secret := awscdk.NewCfnParameter(stack, jsii.String("GoogleClientSecret"), &awscdk.CfnParameterProps{
			Type: jsii.String("String"), NoEcho: jsii.Bool(true), Description: jsii.String("Secret of our Google sign-in client"),
		})
		google = awscognito.NewUserPoolIdentityProviderGoogle(stack, jsii.String("Google"), &awscognito.UserPoolIdentityProviderGoogleProps{
			UserPool: users, ClientId: jsii.String(id), ClientSecretValue: awscdk.SecretValue_CfnParameter(secret),
			Scopes: jsii.Strings("openid", "email"),
			AttributeMapping: &awscognito.AttributeMapping{
				Email: awscognito.ProviderAttribute_GOOGLE_EMAIL(),
				// Without this Cognito treats every Google address as unconfirmed.
				EmailVerified: awscognito.ProviderAttribute_GOOGLE_EMAIL_VERIFIED(),
			},
		})
		ways = append(ways, awscognito.UserPoolClientIdentityProvider_GOOGLE())
	}
	client := users.AddClient(jsii.String("Dashboard"), &awscognito.UserPoolClientOptions{
		GenerateSecret: jsii.Bool(false), // the dashboard uses PKCE instead
		// Our own sign-in page passes the password on (dashboard/src/app/auth/password).
		AuthFlows: &awscognito.AuthFlow{UserPassword: jsii.Bool(true)},
		OAuth: &awscognito.OAuthSettings{
			Flows:        &awscognito.OAuthFlows{AuthorizationCodeGrant: jsii.Bool(true)},
			Scopes:       &[]awscognito.OAuthScope{awscognito.OAuthScope_OPENID(), awscognito.OAuthScope_EMAIL(), awscognito.OAuthScope_PROFILE()},
			CallbackUrls: jsii.Strings(apiURL + "/auth/callback"),
			LogoutUrls:   jsii.Strings(apiURL + "/"),
		},
		IdTokenValidity: awscdk.Duration_Hours(jsii.Number(8)), // how long a sign-in lasts
		ReadAttributes: awscognito.NewClientAttributes().WithStandardAttributes(&awscognito.StandardAttributesMask{Email: jsii.Bool(true), EmailVerified: jsii.Bool(true)}).
			WithCustomAttributes(jsii.String("tenant")),
		// Deliberately without "tenant".
		WriteAttributes:            awscognito.NewClientAttributes().WithStandardAttributes(&awscognito.StandardAttributesMask{Email: jsii.Bool(true)}),
		PreventUserExistenceErrors: jsii.Bool(true),
		SupportedIdentityProviders: &ways,
	})
	if google != nil {
		client.Node().AddDependency(google)
	}

	// --- downloads bucket (for the one-click Connect link) ---
	// Any AWS account must be able to read these two files to connect: the stack's
	// template and the proxy's code. Neither holds a secret. Nothing else goes here.
	downloads := awss3.NewBucket(stack, jsii.String("Downloads"), &awss3.BucketProps{
		Encryption:        awss3.BucketEncryption_S3_MANAGED,
		BlockPublicAccess: awss3.BlockPublicAccess_BLOCK_ACLS_ONLY(),
		PublicReadAccess:  jsii.Bool(true),
		EnforceSSL:        jsii.Bool(true),
		RemovalPolicy:     awscdk.RemovalPolicy_DESTROY,
		AutoDeleteObjects: jsii.Bool(true),
	})
	templateURL := fmt.Sprintf("https://%s.s3.%s.amazonaws.com/customer-stack.json", *downloads.BucketName(), *stack.Region())

	// --- the root-cause agent on Bedrock AgentCore Runtime ---
	// Without it the dashboard asks the ai service, which runs the same agent.
	agentArn := ""
	googleSignIn := ""
	if google != nil {
		googleSignIn = "1"
	}
	var mayAskAgent []awsiam.PolicyStatement
	if useAgentCore() {
		arn := rootCauseAgent(stack, aiAsset, apiKey, hiveKey, apiURL)
		agentArn = *arn
		mayAskAgent = []awsiam.PolicyStatement{awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
			Actions:   jsii.Strings("bedrock-agentcore:InvokeAgentRuntime"),
			Resources: &[]*string{arn, jsii.String(*arn + "/*")},
		})}
		awscdk.NewCfnOutput(stack, jsii.String("AgentRuntimeArn"), &awscdk.CfnOutputProps{Value: arn})
	}

	// --- services ---
	binary := []string{"/app/service", "healthcheck"}
	python := []string{"python", "-m", "ai", "healthcheck"}
	n := copies()
	services := []service{
		{name: "ingestion", port: 8081, copies: n, health: binary, cpu: 256, memMiB: 512, image: rustImg("ingestion"), tables: []string{"usage_events"}, reads: []string{"api_keys"},
			env: map[string]string{"INGEST_LISTEN": "0.0.0.0:8081"}},
		{name: "cost", port: 8082, copies: n, health: binary, cpu: 256, memMiB: 512, image: rustImg("cost"), tables: []string{"usage_events", "cost_by_minute", "leases", "loops", "cost_tests"}, reads: []string{"prices"}, stream: true,
			env: map[string]string{"COST_LISTEN": "0.0.0.0:8082", "AQ_METRICS": "1"}},
		{name: "limit", port: 8083, copies: n, health: binary, cpu: 256, memMiB: 512, image: rustImg("limit"), tables: []string{"budgets", "limit_state", "leases", "loops", "cost_tests", "changes", "prices"}, reads: []string{"api_keys", "tenants"},
			env: map[string]string{"LIMIT_LISTEN": "0.0.0.0:8083", "COST_URL": url("cost", 8082), "CONTROL_URL": url("control", 8084), "NOTIFY_URL": url("notification", 8085)}},
		{name: "control", port: 8084, copies: n, health: binary, cpu: 256, memMiB: 512, image: goImg("control"), tables: []string{"decisions"}, reads: []string{"tenants"},
			env: map[string]string{"CONTROL_LISTEN": "0.0.0.0:8084", "LIMIT_URL": url("limit", 8083), "NOTIFY_URL": url("notification", 8085)}},
		{name: "notification", port: 8085, copies: n, health: binary, cpu: 256, memMiB: 512, image: goImg("notification"), tables: []string{"alerts", "channels"},
			env: map[string]string{"NOTIFY_LISTEN": "0.0.0.0:8085", "APP_URL": apiURL, "ALERT_TOPIC_PREFIX": "aq-alerts-"},
			extra: []awsiam.PolicyStatement{awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
				Actions:   jsii.Strings("sns:CreateTopic", "sns:Subscribe", "sns:Unsubscribe", "sns:ListSubscriptionsByTopic", "sns:Publish"),
				Resources: jsii.Strings(fmt.Sprintf("arn:aws:sns:%s:%s:aq-alerts-*", *stack.Region(), *stack.Account())),
			})}},
		{name: "optimisation", port: 8087, copies: 1, health: binary, cpu: 256, memMiB: 512, image: goImg("optimisation"),
			env: map[string]string{"OPTIMISE_LISTEN": "0.0.0.0:8087", "COST_URL": url("cost", 8082), "LIMIT_URL": url("limit", 8083)},
			extra: []awsiam.PolicyStatement{awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
				Actions: jsii.Strings("pricing:GetProducts"), Resources: jsii.Strings("*"),
			})}},
		{name: "account", port: 8088, copies: 1, health: binary, cpu: 256, memMiB: 512, image: goImg("account"), tables: []string{"connections", "api_keys", "changes", "tenants"},
			env: map[string]string{"ACCOUNT_LISTEN": "0.0.0.0:8088", "PLATFORM_ACCOUNT_ID": *stack.Account(), "PLATFORM_API_URL": apiURL,
				"CUSTOMER_TEMPLATE_URL": templateURL, "UPSTREAM_BASE_URL": hiveBase, "NOTIFY_URL": url("notification", 8085), "LIMIT_URL": url("limit", 8083), "OPTIMISE_URL": url("optimisation", 8087),
				"CUSTOMER_CODE_BUCKET": *downloads.BucketName(), "USER_POOL_ID": *users.UserPoolId()},
			extra: []awsiam.PolicyStatement{awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
				Actions: jsii.Strings("cognito-idp:AdminCreateUser", "cognito-idp:AdminDeleteUser", "cognito-idp:AdminAddUserToGroup", "cognito-idp:AdminRemoveUserFromGroup",
					"cognito-idp:AdminGetUser", "cognito-idp:AdminUpdateUserAttributes", "cognito-idp:ListUsers"), // sign-up
				Resources: &[]*string{users.UserPoolArn()},
			}), awsiam.NewPolicyStatement(&awsiam.PolicyStatementProps{
				// Only roles made by our customer stack, and only with the customer's external ID.
				Actions: jsii.Strings("sts:AssumeRole"), Resources: jsii.Strings("arn:aws:iam::*:role/aq-connector-*"),
			})}},
		{name: "ai", port: 8086, copies: 1, health: append(python[:4:4], "serve"), cpu: 256, memMiB: 1024, image: aiImg, cmd: []string{"serve"}, tables: []string{"detection_state", "detection_settings"},
			env: map[string]string{"AI_PORT": "8086", "COST_URL": url("cost", 8082), "LIMIT_URL": url("limit", 8083), "NOTIFY_URL": url("notification", 8085), "PROXY_URL": hiveBase}},
		{name: "detector", copies: n, health: append(python[:4:4], "detect"), cpu: 256, memMiB: 1024, image: aiImg, cmd: []string{"detect"}, tables: []string{"detection_state", "detection_settings", "leases"}, reads: []string{"tenants"},
			env: map[string]string{"CONTROL_URL": url("control", 8084), "INGEST_URL": url("ingestion", 8081), "DEMO_TENANT": demoTenant, "COST_URL": url("cost", 8082), "LIMIT_URL": url("limit", 8083), "NOTIFY_URL": url("notification", 8085), "PROXY_URL": hiveBase}},
		{name: "dashboard", port: 3000, copies: n, health: []string{"node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"}, cpu: 512, memMiB: 1024, image: fromAsset(image("Img_dashboard", "docker/dashboard.Dockerfile", nil, "dashboard")),
			env: map[string]string{"COST_API_URL": url("cost", 8082), "LIMIT_API_URL": url("limit", 8083), "CONTROL_API_URL": url("control", 8084),
				"NOTIFY_API_URL": url("notification", 8085), "AI_API_URL": url("ai", 8086), "OPTIMISE_API_URL": url("optimisation", 8087),
				"ACCOUNT_API_URL": url("account", 8088), "AGENTCORE_RUNTIME_ARN": agentArn,
				"COGNITO_ISSUER": *users.UserPoolProviderUrl(), "COGNITO_CLIENT_ID": *client.UserPoolClientId(),
				"COGNITO_DOMAIN": *signIn.BaseUrl(nil), "GOOGLE_SIGNIN": googleSignIn, "APP_URL": apiURL, "DEMO_TENANT": demoTenant},
			extra: mayAskAgent},
	}

	listeners := map[string]awselasticloadbalancingv2.ApplicationListener{}
	logGroups := map[string]awslogs.LogGroup{}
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
		logs := awslogs.NewLogGroup(stack, jsii.String("Logs_"+s.name), &awslogs.LogGroupProps{
			Retention: awslogs.RetentionDays_ONE_WEEK, RemovalPolicy: awscdk.RemovalPolicy_DESTROY,
		})
		logGroups[s.name] = logs
		container := task.AddContainer(jsii.String(s.name), &awsecs.ContainerDefinitionOptions{
			Image:       s.image,
			Command:     cmd,
			Environment: &env,
			Secrets:     &secrets,
			Logging: awsecs.LogDrivers_AwsLogs(&awsecs.AwsLogDriverProps{
				StreamPrefix: jsii.String(s.name), LogGroup: logs,
			}),
			HealthCheck: &awsecs.HealthCheck{
				Command:  jsii.Strings(append([]string{"CMD"}, s.health...)...),
				Interval: awscdk.Duration_Seconds(jsii.Number(15)), Timeout: awscdk.Duration_Seconds(jsii.Number(5)),
				Retries: jsii.Number(3), StartPeriod: awscdk.Duration_Seconds(jsii.Number(60)),
			},
			// Time to finish work in progress after being asked to stop.
			StopTimeout: awscdk.Duration_Seconds(jsii.Number(30)),
		})
		if s.port > 0 {
			container.AddPortMappings(&awsecs.PortMapping{ContainerPort: jsii.Number(float64(s.port))})
		}
		for _, t := range s.tables {
			tables[t].GrantReadWriteData(task.TaskRole())
		}
		for _, t := range s.reads {
			tables[t].GrantReadData(task.TaskRole())
		}
		if s.stream {
			tables["usage_events"].GrantStreamRead(task.TaskRole())
		}
		for _, st := range s.extra {
			task.AddToTaskRolePolicy(st)
		}
		props := &awsecs.FargateServiceProps{
			Cluster: cluster, TaskDefinition: task, DesiredCount: jsii.Number(float64(s.copies)),
			AssignPublicIp: jsii.Bool(true), // no NAT gateway: tasks reach AWS and the AI provider directly
			VpcSubnets:     &awsec2.SubnetSelection{SubnetType: awsec2.SubnetType_PUBLIC},
			SecurityGroups: &[]awsec2.ISecurityGroup{sg},
			CircuitBreaker: &awsecs.DeploymentCircuitBreaker{Rollback: jsii.Bool(true)},
			// Deploys start the new copy before stopping the old one.
			MinHealthyPercent: jsii.Number(100), MaxHealthyPercent: jsii.Number(200),
		}
		if s.port > 0 {
			props.HealthCheckGracePeriod = awscdk.Duration_Seconds(jsii.Number(90))
		}
		svc := awsecs.NewFargateService(stack, jsii.String("Svc_"+s.name), props)
		if s.port > 0 {
			health := "/healthz"
			if s.name == "ai" {
				health = "/ping"
			}
			listener := alb.AddListener(jsii.String("Port_"+s.name), &awselasticloadbalancingv2.BaseApplicationListenerProps{
				Port: jsii.Number(float64(s.port)), Protocol: awselasticloadbalancingv2.ApplicationProtocol_HTTP, Open: jsii.Bool(false),
			})
			listener.AddTargets(jsii.String("To"), &awselasticloadbalancingv2.AddApplicationTargetsProps{
				Port: jsii.Number(float64(s.port)), Protocol: awselasticloadbalancingv2.ApplicationProtocol_HTTP,
				Targets:             &[]awselasticloadbalancingv2.IApplicationLoadBalancerTarget{svc},
				DeregistrationDelay: awscdk.Duration_Seconds(jsii.Number(20)),
				HealthCheck: &awselasticloadbalancingv2.HealthCheck{
					Path: jsii.String(health), Interval: awscdk.Duration_Seconds(jsii.Number(10)),
					Timeout: awscdk.Duration_Seconds(jsii.Number(5)), HealthyThresholdCount: jsii.Number(2), UnhealthyThresholdCount: jsii.Number(3),
				},
			})
			listeners[s.name] = listener
		}
	}

	route := func(path string, method awsapigatewayv2.HttpMethod, target string) awsapigatewayv2.HttpRoute {
		return (*httpAPI.AddRoutes(&awsapigatewayv2.AddRoutesOptions{
			Path:    jsii.String(path),
			Methods: &[]awsapigatewayv2.HttpMethod{method},
			Integration: awsapigatewayv2integrations.NewHttpAlbIntegration(
				jsii.String(fmt.Sprintf("To_%s_%s", target, strings.NewReplacer("/", "_", "{", "", "}", "", "+", "").Replace(path))),
				listeners[target], &awsapigatewayv2integrations.HttpAlbIntegrationProps{VpcLink: vpcLink}),
		}))[0]
	}
	// For customer proxies.
	events := route("/v1/events", awsapigatewayv2.HttpMethod_POST, "ingestion")
	rules := route("/v1/rules", awsapigatewayv2.HttpMethod_GET, "limit")
	route("/v1/tests/claim", awsapigatewayv2.HttpMethod_POST, "limit")
	route("/v1/held", awsapigatewayv2.HttpMethod_POST, "limit")
	// Proxies call these two for every customer request, so they get more room.
	busy := map[string]interface{}{"ThrottlingRateLimit": 300, "ThrottlingBurstLimit": 600, "DetailedMetricsEnabled": true}
	stage.SetRouteSettings(map[string]interface{}{"POST /v1/events": busy, "GET /v1/rules": busy})
	stage.Node().AddDependency(events, rules)
	// For the root-cause agent on AgentCore (all need the internal key).
	route("/v1/requests", awsapigatewayv2.HttpMethod_GET, "cost")
	route("/v1/state", awsapigatewayv2.HttpMethod_GET, "limit")
	// Everything else: the dashboard.
	route("/{proxy+}", awsapigatewayv2.HttpMethod_ANY, "dashboard")
	route("/", awsapigatewayv2.HttpMethod_ANY, "dashboard")

	watch(stack, httpAPI.ApiId(), cluster, logGroups, alertEmail.ValueAsString())

	awscdk.NewCfnOutput(stack, jsii.String("UserPoolId"), &awscdk.CfnOutputProps{Value: users.UserPoolId()})
	awscdk.NewCfnOutput(stack, jsii.String("DashboardUrl"), &awscdk.CfnOutputProps{Value: jsii.String(apiURL)})
	awscdk.NewCfnOutput(stack, jsii.String("DownloadsBucket"), &awscdk.CfnOutputProps{Value: downloads.BucketName()})
	awscdk.NewCfnOutput(stack, jsii.String("InternalApiKeySecret"), &awscdk.CfnOutputProps{Value: apiKey.SecretName()})
	return stack
}

// rootCauseAgent runs the agent on Bedrock AgentCore Runtime and returns its ARN.
func rootCauseAgent(stack awscdk.Stack, aiAsset awsecrassets.DockerImageAsset, apiKey, hiveKey awssecretsmanager.Secret, apiURL string) *string {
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
	apiKey.GrantRead(agentRole, nil)
	hiveKey.GrantRead(agentRole, nil)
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
			"COST_URL":   jsii.String(apiURL),
			"LIMIT_URL":  jsii.String(apiURL),
			"NOTIFY_URL": jsii.String(apiURL),
			// Only where the keys are; the agent reads them when it starts.
			"AQ_API_KEY_SECRET_ARN":   apiKey.SecretArn(),
			"HIVE_API_KEY_SECRET_ARN": hiveKey.SecretArn(),
			"AWS_DEFAULT_REGION":      stack.Region(),
			"PROXY_URL":               jsii.String(hiveBase),
			"AI_HOST":                 jsii.String("0.0.0.0"),
			"AI_PORT":                 jsii.String("8080"),
		},
	})
	return agent.AttrAgentRuntimeArn()
}
