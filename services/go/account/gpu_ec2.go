package main

import (
	"context"
	"encoding/base64"
	"errors"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/ec2"
	ec2types "github.com/aws/aws-sdk-go-v2/service/ec2/types"
	"github.com/aws/aws-sdk-go-v2/service/servicequotas"
	"github.com/aws/smithy-go"
)

// AWS's own image with the NVIDIA driver. AWS keeps this name pointing at the newest one.
const gpuImage = "resolve:ssm:/aws/service/deeplearning/ami/x86_64/base-oss-nvidia-driver-gpu-amazon-linux-2023/latest/ami-id"

// Tags: the customer's stack lets us end only what carries gpuTag.
const (
	gpuTag   = "aq-managed"
	gpuIDTag = "aq-server"
)

// ec2Cloud is the customer's account, through the role their stack gave us.
type ec2Cloud struct{ api *ec2.Client }

// readGPULimits reads Service Quotas: vCPUs of running on-demand servers, G and VT types, then P types.
func readGPULimits(ctx context.Context, cfg aws.Config) (out GPULimits, err error) {
	api := servicequotas.NewFromConfig(cfg)
	for code, to := range map[string]*float64{"L-DB2E81BA": &out.GandVT, "L-417A185B": &out.P} {
		got, err := api.GetServiceQuota(ctx, &servicequotas.GetServiceQuotaInput{ServiceCode: aws.String("ec2"), QuotaCode: &code})
		if err != nil {
			return out, err
		}
		*to = aws.ToFloat64(got.Quota.Value)
	}
	return out, nil
}

func tag(k, v string) ec2types.Tag { return ec2types.Tag{Key: &k, Value: &v} }

func (e ec2Cloud) Launch(ctx context.Context, id, tenant string, minutes int) (string, error) {
	nets, err := e.api.DescribeSubnets(ctx, &ec2.DescribeSubnetsInput{Filters: []ec2types.Filter{{Name: aws.String("default-for-az"), Values: []string{"true"}}}})
	if err != nil {
		return "", err
	}
	if len(nets.Subnets) == 0 {
		return "", refusal("This AWS account has no default network in this region, so there is nowhere to start the server.")
	}
	tags := []ec2types.Tag{tag(gpuTag, "gpu"), tag(gpuIDTag, id), tag("aq-tenant", tenant), tag("Name", "AlphaQHard GPU (deletes itself)")}
	// Zones run out of GPUs one at a time, so try each.
	for i, n := range nets.Subnets {
		out, err := e.api.RunInstances(ctx, &ec2.RunInstancesInput{
			// The same id can never start a second server in a zone.
			ClientToken: aws.String(id + "-" + aws.ToString(n.AvailabilityZoneId)),
			ImageId:     aws.String(gpuImage), InstanceType: ec2types.InstanceType(gpuType), MinCount: aws.Int32(1), MaxCount: aws.Int32(1),
			InstanceInitiatedShutdownBehavior: ec2types.ShutdownBehaviorTerminate,
			UserData:                          aws.String(base64.StdEncoding.EncodeToString([]byte(bootScript(minutes)))),
			MetadataOptions:                   &ec2types.InstanceMetadataOptionsRequest{HttpTokens: ec2types.HttpTokensStateRequired},
			// No public address: it cannot be reached from the internet, and needs nothing from it.
			NetworkInterfaces: []ec2types.InstanceNetworkInterfaceSpecification{{
				DeviceIndex: aws.Int32(0), SubnetId: n.SubnetId, AssociatePublicIpAddress: aws.Bool(false), DeleteOnTermination: aws.Bool(true),
			}},
			TagSpecifications: []ec2types.TagSpecification{
				{ResourceType: ec2types.ResourceTypeInstance, Tags: tags}, {ResourceType: ec2types.ResourceTypeVolume, Tags: tags},
			},
		})
		var api smithy.APIError
		if errors.As(err, &api) && i < len(nets.Subnets)-1 && (api.ErrorCode() == "InsufficientInstanceCapacity" || api.ErrorCode() == "Unsupported") {
			continue
		}
		if err != nil {
			return "", err
		}
		return aws.ToString(out.Instances[0].InstanceId), nil
	}
	return "", errors.New("no zone tried") // not reached
}

func (e ec2Cloud) Find(ctx context.Context, id string) (string, error) {
	out, err := e.api.DescribeInstances(ctx, &ec2.DescribeInstancesInput{Filters: []ec2types.Filter{{Name: aws.String("tag:" + gpuIDTag), Values: []string{id}}}})
	if err != nil {
		return "", err
	}
	for _, r := range out.Reservations {
		for _, i := range r.Instances {
			return aws.ToString(i.InstanceId), nil
		}
	}
	return "", nil
}

func (e ec2Cloud) State(ctx context.Context, instanceID string) (string, error) {
	out, err := e.api.DescribeInstances(ctx, &ec2.DescribeInstancesInput{InstanceIds: []string{instanceID}})
	var api smithy.APIError
	if errors.As(err, &api) && strings.HasPrefix(api.ErrorCode(), "InvalidInstanceID") {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	for _, r := range out.Reservations {
		for _, i := range r.Instances {
			return string(i.State.Name), nil
		}
	}
	return "", nil
}

func (e ec2Cloud) Printed(ctx context.Context, instanceID string) (string, error) {
	out, err := e.api.GetConsoleOutput(ctx, &ec2.GetConsoleOutputInput{InstanceId: &instanceID, Latest: aws.Bool(true)})
	if err != nil {
		return "", err
	}
	text, err := base64.StdEncoding.DecodeString(aws.ToString(out.Output))
	return string(text), err
}

func (e ec2Cloud) Terminate(ctx context.Context, instanceID string) error {
	_, err := e.api.TerminateInstances(ctx, &ec2.TerminateInstancesInput{InstanceIds: []string{instanceID}})
	var api smithy.APIError
	if errors.As(err, &api) && strings.HasPrefix(api.ErrorCode(), "InvalidInstanceID") {
		return nil // already gone
	}
	return err
}
