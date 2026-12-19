module github.com/Klaidoscope14/AlphaQHard/services/go/account

go 1.26.3

toolchain go1.26.12

require (
	github.com/aws/aws-sdk-go-v2 v1.51.1
	github.com/aws/aws-sdk-go-v2/config v1.34.2
	github.com/aws/aws-sdk-go-v2/credentials v1.22.2
	github.com/aws/aws-sdk-go-v2/service/cloudformation v1.89.2
	github.com/aws/aws-sdk-go-v2/service/dynamodb v1.76.2
	github.com/aws/aws-sdk-go-v2/service/iam v1.72.2
	github.com/aws/aws-sdk-go-v2/service/lambda v1.122.1
	github.com/aws/aws-sdk-go-v2/service/sts v1.57.2
	github.com/google/uuid v1.6.0
)

require github.com/aws/aws-sdk-go-v2/service/ecs v1.109.1

require github.com/aws/aws-sdk-go-v2/service/cognitoidentityprovider v1.82.2

require github.com/aws/aws-sdk-go-v2/service/ec2 v1.356.1

require github.com/aws/aws-sdk-go-v2/service/servicequotas v1.45.2

require github.com/aws/aws-sdk-go-v2/service/eks v1.108.2

require (
	github.com/Klaidoscope14/AlphaQHard/services/go/kit v0.0.0
	github.com/aws/aws-sdk-go-v2/aws/protocol/eventstream v1.8.1 // indirect
	github.com/aws/aws-sdk-go-v2/feature/ec2/imds v1.20.16 // indirect
	github.com/aws/aws-sdk-go-v2/internal/configsources v1.5.19 // indirect
	github.com/aws/aws-sdk-go-v2/internal/endpoints/v2 v2.8.19 // indirect
	github.com/aws/aws-sdk-go-v2/internal/v4a v1.5.19 // indirect
	github.com/aws/aws-sdk-go-v2/service/internal/accept-encoding v1.13.31 // indirect
	github.com/aws/aws-sdk-go-v2/service/internal/endpoint-discovery v1.13.19 // indirect
	github.com/aws/aws-sdk-go-v2/service/internal/presigned-url v1.14.19 // indirect
	github.com/aws/aws-sdk-go-v2/service/signin v1.16.2 // indirect
	github.com/aws/aws-sdk-go-v2/service/sso v1.41.2 // indirect
	github.com/aws/aws-sdk-go-v2/service/ssooidc v1.46.2 // indirect
	github.com/aws/smithy-go v1.31.2
)

replace github.com/Klaidoscope14/AlphaQHard/services/go/kit => ../kit
