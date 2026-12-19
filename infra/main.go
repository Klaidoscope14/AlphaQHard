// Command infra defines all AWS infrastructure for the product with AWS CDK.
//
// Stacks:
//   - PlatformStack: our own platform, deployed to our AWS account in Mumbai.
//   - CustomerStack: the one-click stack customers run in their own account
//     (proxy, permission role). Synthesised as a template.
//   - DemoAppsStack: sample customer apps (Python, Java, and one without AI).
package main

import (
	"os"

	"github.com/Klaidoscope14/AlphaQHard/infra/customer"
	"github.com/Klaidoscope14/AlphaQHard/infra/demo"
	"github.com/Klaidoscope14/AlphaQHard/infra/platform"
	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/jsii-runtime-go"
)

const region = "ap-south-1"

// account is the AWS account to deploy to. Without an AWS sign-in (CI only
// generates the templates) any valid number will do.
func account() string {
	if a := os.Getenv("CDK_DEFAULT_ACCOUNT"); a != "" {
		return a
	}
	return "000000000000"
}

func main() {
	defer jsii.Close()

	app := awscdk.NewApp(nil)
	awscdk.Tags_Of(app).Add(jsii.String("project"), jsii.String("alphaqhard"), nil)

	platform.NewStack(app, "PlatformStack", &awscdk.StackProps{
		Env: &awscdk.Environment{
			Account: jsii.String(account()),
			Region:  jsii.String(region),
		},
		Description: jsii.String("AI cost platform: our services"),
	})

	// Environment-agnostic on purpose: the same template must work in any
	// customer's account and region.
	customer.NewStack(app, "CustomerStack", &awscdk.StackProps{
		Description: jsii.String("AI cost platform: proxy and role in the customer's account"),
		// Customers' accounts have never seen CDK. Without this the template asks
		// for a setting only CDK's own setup makes, and cannot be created at all.
		Synthesizer: awscdk.NewDefaultStackSynthesizer(&awscdk.DefaultStackSynthesizerProps{GenerateBootstrapVersionRule: jsii.Bool(false)}),
	})

	demo.NewStack(app, "DemoAppsStack", &awscdk.StackProps{
		Env: &awscdk.Environment{
			Account: jsii.String(account()),
			Region:  jsii.String(region),
		},
		Description: jsii.String("AI cost platform: sample customer apps for the demo"),
	})

	app.Synth(nil)
}
