// Package demo holds three sample "customer" apps for the demo: two that call
// an AI provider (Python and Java on Amazon Corretto) and one with no AI at
// all. The Connect wizard should find and pre-tick the first two only.
package demo

import (
	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awslambda"
	"github.com/aws/aws-cdk-go/awscdk/v2/awslogs"
	"github.com/aws/constructs-go/constructs/v10"
	"github.com/aws/jsii-runtime-go"
)

// NewStack creates the demo apps stack.
func NewStack(scope constructs.Construct, id string, props *awscdk.StackProps) awscdk.Stack {
	stack := awscdk.NewStack(scope, &id, props)
	hiveKey := awscdk.NewCfnParameter(stack, jsii.String("HiveApiKey"), &awscdk.CfnParameterProps{
		Type: jsii.String("String"), NoEcho: jsii.Bool(true),
		Description: jsii.String("The sample apps' own AI provider key"),
	})
	ai := func(fid, name, desc string, runtime awslambda.Runtime, code awslambda.Code, handler string, mem float64) awslambda.Function {
		logs := awslogs.NewLogGroup(stack, jsii.String(fid+"Logs"), &awslogs.LogGroupProps{
			Retention: awslogs.RetentionDays_ONE_WEEK, RemovalPolicy: awscdk.RemovalPolicy_DESTROY,
		})
		return awslambda.NewFunction(stack, jsii.String(fid), &awslambda.FunctionProps{
			FunctionName: jsii.String(name),
			Description:  jsii.String(desc),
			Runtime:      runtime,
			Architecture: awslambda.Architecture_ARM_64(),
			Handler:      jsii.String(handler),
			Code:         code,
			MemorySize:   jsii.Number(mem),
			// Longer than the proxy may hold a call (5 minutes) plus the answer.
			Timeout:  awscdk.Duration_Minutes(jsii.Number(6)),
			LogGroup: logs,
			// The app's own key. No OPENAI_BASE_URL yet: the Connect wizard adds it.
			Environment: &map[string]*string{"HIVE_API_KEY": hiveKey.ValueAsString()},
		})
	}
	// Called through an alias, so it can be rolled back from our dashboard.
	python := ai("GiftShopPython", "gift-shop-python", "Sample AI app: festive gift helper (Python)",
		awslambda.Runtime_PYTHON_3_13(), awslambda.Code_FromAsset(jsii.String("../samples/lambda-python"), nil), "handler.handler", 256)
	awslambda.NewAlias(stack, jsii.String("GiftShopPythonLive"), &awslambda.AliasProps{
		AliasName: jsii.String("live"), Version: python.CurrentVersion(),
	})
	ai("GiftShopJava", "gift-shop-java", "Sample AI app: festive greetings (Java 21, Amazon Corretto)",
		awslambda.Runtime_JAVA_21(), awslambda.Code_FromAsset(jsii.String("../samples/lambda-java/build/gift-shop.jar"), nil),
		"GiftShop::handleRequest", 512)

	// No AI: should be left unticked.
	logs := awslogs.NewLogGroup(stack, jsii.String("ImageResizerLogs"), &awslogs.LogGroupProps{
		Retention: awslogs.RetentionDays_ONE_WEEK, RemovalPolicy: awscdk.RemovalPolicy_DESTROY,
	})
	awslambda.NewFunction(stack, jsii.String("ImageResizer"), &awslambda.FunctionProps{
		FunctionName: jsii.String("image-resizer"),
		Description:  jsii.String("Sample app with no AI"),
		Runtime:      awslambda.Runtime_NODEJS_22_X(),
		Architecture: awslambda.Architecture_ARM_64(),
		Handler:      jsii.String("index.handler"),
		Code:         awslambda.Code_FromAsset(jsii.String("../samples/lambda-node"), nil),
		LogGroup:     logs,
	})
	return stack
}
