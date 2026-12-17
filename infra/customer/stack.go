// Package customer holds the one-click stack customers run in their own
// AWS account: our proxy, a permission role we borrow, and a sample bucket.
package customer

import (
	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsssm"
	"github.com/aws/constructs-go/constructs/v10"
	"github.com/aws/jsii-runtime-go"
)

// NewStack creates the customer stack. Filled in during Phase 4.
func NewStack(scope constructs.Construct, id string, props *awscdk.StackProps) awscdk.Stack {
	stack := awscdk.NewStack(scope, &id, props)

	awsssm.NewStringParameter(stack, jsii.String("ConnectorVersion"), &awsssm.StringParameterProps{
		ParameterName: jsii.String("/alphaqhard/connector/version"),
		StringValue:   jsii.String("phase-0"),
		Description:   jsii.String("Installed connector version"),
	})

	return stack
}
