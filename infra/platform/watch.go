package platform

// Watching ourselves: alarms that email us, and one CloudWatch dashboard.

import (
	"github.com/aws/aws-cdk-go/awscdk/v2"
	"github.com/aws/aws-cdk-go/awscdk/v2/awscloudwatch"
	"github.com/aws/aws-cdk-go/awscdk/v2/awscloudwatchactions"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsecs"
	"github.com/aws/aws-cdk-go/awscdk/v2/awsevents"
	"github.com/aws/aws-cdk-go/awscdk/v2/awseventstargets"
	"github.com/aws/aws-cdk-go/awscdk/v2/awslogs"
	"github.com/aws/aws-cdk-go/awscdk/v2/awssns"
	"github.com/aws/aws-cdk-go/awscdk/v2/awssnssubscriptions"
	"github.com/aws/jsii-runtime-go"
)

func watch(stack awscdk.Stack, apiID *string, cluster awsecs.Cluster, logs map[string]awslogs.LogGroup, email *string) {
	topic := awssns.NewTopic(stack, jsii.String("Problems"), &awssns.TopicProps{DisplayName: jsii.String("AI cost platform problems")})
	topic.AddSubscription(awssnssubscriptions.NewEmailSubscription(email, nil))

	api := func(name, stat string) awscloudwatch.Metric {
		return awscloudwatch.NewMetric(&awscloudwatch.MetricProps{
			Namespace: jsii.String("AWS/ApiGateway"), MetricName: jsii.String(name), Statistic: jsii.String(stat),
			DimensionsMap: &map[string]*string{"ApiId": apiID}, Period: awscdk.Duration_Minutes(jsii.Number(1)),
		})
	}
	lag := awscloudwatch.NewMetric(&awscloudwatch.MetricProps{
		Namespace: jsii.String("AlphaQHard"), MetricName: jsii.String("StreamLagSeconds"), Statistic: jsii.String("Maximum"),
		DimensionsMap: &map[string]*string{"Service": jsii.String("cost")}, Period: awscdk.Duration_Minutes(jsii.Number(1)),
	})
	agentFailures := logs["dashboard"].AddMetricFilter(jsii.String("AgentFailures"), &awslogs.MetricFilterOptions{
		FilterPattern:   awslogs.FilterPattern_Literal(jsii.String("AGENT_CALL_FAILED")),
		MetricNamespace: jsii.String("AlphaQHard"), MetricName: jsii.String("AgentFailures"), MetricValue: jsii.String("1"),
	}).Metric(&awscloudwatch.MetricOptions{Statistic: jsii.String("Sum"), Period: awscdk.Duration_Minutes(jsii.Number(5))})

	alarm := func(id, what string, m awscloudwatch.IMetric, threshold, periods float64, missing awscloudwatch.TreatMissingData) {
		a := awscloudwatch.NewAlarm(stack, jsii.String(id), &awscloudwatch.AlarmProps{
			AlarmDescription: jsii.String(what), Metric: m, Threshold: jsii.Number(threshold), EvaluationPeriods: jsii.Number(periods),
			ComparisonOperator: awscloudwatch.ComparisonOperator_GREATER_THAN_OR_EQUAL_TO_THRESHOLD, TreatMissingData: missing,
		})
		a.AddAlarmAction(awscloudwatchactions.NewSnsAction(topic))
		a.AddOkAction(awscloudwatchactions.NewSnsAction(topic))
	}
	quiet := awscloudwatch.TreatMissingData_NOT_BREACHING
	alarm("ApiErrors", "Our API is answering with errors: 5 or more a minute for 3 minutes", api("5xx", "Sum"), 5, 3, quiet)
	// No numbers at all means nobody is counting cost, so budgets are blind.
	alarm("CostStreamLag", "Cost counting is 2 minutes behind, or has stopped", lag, 120, 5, awscloudwatch.TreatMissingData_BREACHING)
	alarm("AgentFailing", "AI explanations are failing: 3 or more in 5 minutes", agentFailures, 3, 1, quiet)

	// A container that crashes or fails its health check, or a deploy that fails.
	target := awseventstargets.NewSnsTopic(topic, &awseventstargets.SnsTopicProps{})
	crash := awsevents.NewRule(stack, jsii.String("TaskCrashed"), &awsevents.RuleProps{
		Description: jsii.String("A platform container crashed"),
		EventPattern: &awsevents.EventPattern{
			Source: jsii.Strings("aws.ecs"), DetailType: jsii.Strings("ECS Task State Change"),
			Detail: &map[string]interface{}{
				"clusterArn": []*string{cluster.ClusterArn()}, "lastStatus": jsii.Strings("STOPPED"),
				"stopCode": jsii.Strings("EssentialContainerExited", "TaskFailedToStart"),
			},
		},
	})
	crash.AddTarget(target)
	deploy := awsevents.NewRule(stack, jsii.String("DeployFailed"), &awsevents.RuleProps{
		Description: jsii.String("A platform service failed to deploy"),
		EventPattern: &awsevents.EventPattern{
			Source: jsii.Strings("aws.ecs"), DetailType: jsii.Strings("ECS Deployment State Change"),
			Detail: &map[string]interface{}{"eventName": jsii.Strings("SERVICE_DEPLOYMENT_FAILED")},
		},
	})
	deploy.AddTarget(target)

	line := func(title string, ms ...awscloudwatch.IMetric) awscloudwatch.IWidget {
		return awscloudwatch.NewGraphWidget(&awscloudwatch.GraphWidgetProps{Title: jsii.String(title), Left: &ms, Width: jsii.Number(12)})
	}
	cpu := []awscloudwatch.IMetric{awscloudwatch.NewMetric(&awscloudwatch.MetricProps{
		Namespace: jsii.String("AWS/ECS"), MetricName: jsii.String("CPUUtilization"), Statistic: jsii.String("Maximum"),
		DimensionsMap: &map[string]*string{"ClusterName": cluster.ClusterName()},
	})}
	awscloudwatch.NewDashboard(stack, jsii.String("Health"), &awscloudwatch.DashboardProps{
		Widgets: &[]*[]awscloudwatch.IWidget{
			{line("Requests a minute", api("Count", "Sum")), line("API errors a minute", api("4xx", "Sum"), api("5xx", "Sum"))},
			{line("API delay (ms, slowest 1%)", api("Latency", "p99")), line("Cost counting delay (s)", lag)},
			{line("AI explanation failures", agentFailures), line("Busiest service CPU (%)", cpu...)},
		},
	})
}
