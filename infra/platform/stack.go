// Package platform holds our own platform's infrastructure.
package platform

import (
	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsssm"
	"github.com/aws/constructs-go/constructs/v10"
	"github.com/aws/jsii-runtime-go"
)

// NewStack creates the platform stack. Phase 0 only proves deployment works;
// services are added from Phase 1 onwards.
func NewStack(scope constructs.Construct, id string, props *awscdk.StackProps) awscdk.Stack {
	stack := awscdk.NewStack(scope, &id, props)

	// A free marker resource so the stack has something to deploy.
	awsssm.NewStringParameter(stack, jsii.String("PlatformVersion"), &awsssm.StringParameterProps{
		ParameterName: jsii.String("/alphaqhard/platform/version"),
		StringValue:   jsii.String("phase-0"),
		Description:   jsii.String("Deployed platform version"),
	})

	return stack
}
