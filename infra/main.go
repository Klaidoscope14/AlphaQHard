// Command infra defines all AWS infrastructure for the product with AWS CDK.
//
// Two stacks:
//   - PlatformStack: our own platform, deployed to our AWS account in Mumbai.
//   - CustomerStack: the one-click stack customers run in their own account
//     (proxy, permission role, sample bucket). Synthesised as a template.
package main

import (
	"os"

	"github.com/Klaidoscope14/AlphaQHard/infra/customer"
	"github.com/Klaidoscope14/AlphaQHard/infra/platform"
	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/jsii-runtime-go"
)

const region = "ap-south-1"

func main() {
	defer jsii.Close()

	app := awscdk.NewApp(nil)
	awscdk.Tags_Of(app).Add(jsii.String("project"), jsii.String("alphaqhard"), nil)

	platform.NewStack(app, "PlatformStack", &awscdk.StackProps{
		Env: &awscdk.Environment{
			Account: jsii.String(os.Getenv("CDK_DEFAULT_ACCOUNT")),
			Region:  jsii.String(region),
		},
		Description: jsii.String("AI cost platform: our services"),
	})

	// Environment-agnostic on purpose: the same template must work in any
	// customer's account and region.
	customer.NewStack(app, "CustomerStack", &awscdk.StackProps{
		Description: jsii.String("AI cost platform: proxy, role and sample bucket in the customer's account"),
	})

	app.Synth(nil)
}
