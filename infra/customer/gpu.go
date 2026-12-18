package customer

import (
	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsiam"
	"github.com/aws/jsii-runtime-go"
)

// allowGPU lets the role start one kind of GPU server, if the customer said yes.
// The limits are here and not only in our code, so AWS enforces them:
//   - one small type, from Amazon's own images, without a public address;
//   - everything it starts is tagged, and it can end only what carries the tag.
func allowGPU(stack awscdk.Stack, role awsiam.Role) {
	choice := awscdk.NewCfnParameter(stack, jsii.String("AllowGpuLaunch"), &awscdk.CfnParameterProps{
		Type: jsii.String("String"), Default: jsii.String("no"), AllowedValues: jsii.Strings("no", "yes"),
		Description: jsii.String("yes: an admin may start one small GPU server (g4dn.xlarge) from the dashboard. It deletes itself after 3 hours at most. You pay AWS for it."),
	})
	yes := awscdk.NewCfnCondition(stack, jsii.String("GpuAllowed"), &awscdk.CfnConditionProps{
		Expression: awscdk.Fn_ConditionEquals(choice.ValueAsString(), jsii.String("yes")),
	})
	ec2 := func(kinds ...string) *[]*string {
		out := []*string{}
		for _, k := range kinds {
			out = append(out, jsii.String("arn:aws:ec2:*:*:"+k+"/*"))
		}
		return &out
	}
	say := func(sid string, actions, resources *[]*string, conditions map[string]interface{}) awsiam.PolicyStatement {
		p := &awsiam.PolicyStatementProps{Sid: jsii.String(sid), Actions: actions, Resources: resources}
		if conditions != nil {
			p.Conditions = &conditions
		}
		return awsiam.NewPolicyStatement(p)
	}
	equals := func(k, v string) map[string]interface{} {
		return map[string]interface{}{"StringEquals": map[string]interface{}{k: v}}
	}
	run := jsii.Strings("ec2:RunInstances")
	policy := awsiam.NewPolicy(stack, jsii.String("GpuLaunch"), &awsiam.PolicyProps{Statements: &[]awsiam.PolicyStatement{
		say("StartOneSmallType", run, ec2("instance"), map[string]interface{}{"StringEquals": map[string]interface{}{
			"ec2:InstanceType": "g4dn.xlarge", "aws:RequestTag/aq-managed": "gpu"}}),
		say("WithoutPublicAddress", run, ec2("network-interface"), map[string]interface{}{"Bool": map[string]interface{}{"ec2:AssociatePublicIpAddress": "false"}}),
		say("WithSmallDisk", run, ec2("volume"), map[string]interface{}{"NumericLessThanEquals": map[string]interface{}{"ec2:VolumeSize": "100"}}),
		say("InTheDefaultNetwork", run, ec2("subnet", "security-group"), nil),
		say("FromAmazonImages", run, jsii.Strings("arn:aws:ec2:*::image/*"), equals("ec2:Owner", "amazon")),
		say("FindNvidiaImage", jsii.Strings("ssm:GetParameters"), jsii.Strings("arn:aws:ssm:*::parameter/aws/service/deeplearning/ami/*"), nil),
		say("TagWhatItStarts", jsii.Strings("ec2:CreateTags"), ec2("instance", "volume"), equals("ec2:CreateAction", "RunInstances")),
		say("SeeServers", jsii.Strings("ec2:DescribeInstances", "ec2:DescribeSubnets"), jsii.Strings("*"), nil),
		say("CheckAndEndOnlyItsOwn", jsii.Strings("ec2:TerminateInstances", "ec2:GetConsoleOutput"), ec2("instance"), equals("aws:ResourceTag/aq-managed", "gpu")),
	}})
	role.AttachInlinePolicy(policy)
	policy.Node().DefaultChild().(awsiam.CfnPolicy).CfnOptions().SetCondition(yes)
}
