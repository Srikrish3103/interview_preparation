"""
Python version of infra/cdk/lib/cost-tracker-stack.ts (same AWS resources, same settings).

Read it top to bottom. Each section builds one AWS piece:
  1. Network   2. Secrets   3. Postgres   4. Redis   5. Queues + topic
  6. S3        7. Shared config   8. API on ECS Fargate   9. Worker on Lambda
  10. Alarms
"""

import os

import bundling_env  # noqa: F401  (sets PATH for esbuild; must load before aws_cdk)
from aws_cdk import (
    CfnOutput,
    Duration,
    RemovalPolicy,
    Stack,
    StackProps,
    aws_cloudwatch as cloudwatch,
    aws_cloudwatch_actions as cw_actions,
    aws_ec2 as ec2,
    aws_ecs as ecs,
    aws_ecs_patterns as ecs_patterns,
    aws_elasticache as elasticache,
    aws_elasticloadbalancingv2 as elbv2,
    aws_lambda as lambda_,
    aws_lambda_event_sources as lambda_events,
    aws_lambda_nodejs as lambda_nodejs,
    aws_logs as logs,
    aws_rds as rds,
    aws_s3 as s3,
    aws_secretsmanager as secretsmanager,
    aws_sns as sns,
    aws_sns_subscriptions as subs,
    aws_sqs as sqs,
)
from constructs import Construct

# The backend code (Dockerfile + Node worker) lives in the sibling app folder.
BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "apps", "backend"))



class CostTrackerStack(Stack):
    def __init__(self, scope: Construct, id: str, stage: str = "dev", **kwargs) -> None:
        super().__init__(scope, id, **kwargs)
        is_prod = stage == "prod"

        # ---------- 1. Network: private VPC, one NAT gateway for outbound traffic ----------
        vpc = ec2.Vpc(self, "Vpc", max_azs=2, nat_gateways=1)
        app_sg = ec2.SecurityGroup(self, "AppSg", vpc=vpc, description="API tasks + worker Lambda")

        # ---------- 2. Secrets: generated JWT secret, never written in code ----------
        jwt_secret = secretsmanager.Secret(
            self,
            "JwtSecret",
            generate_secret_string=secretsmanager.SecretStringGenerator(password_length=48, exclude_punctuation=True),
        )

        # ---------- 3. PostgreSQL (RDS): private, encrypted, only app_sg can connect ----------
        db_sg = ec2.SecurityGroup(self, "DbSg", vpc=vpc)
        db_sg.add_ingress_rule(app_sg, ec2.Port.tcp(5432), "app -> postgres")
        db = rds.DatabaseInstance(
            self,
            "Postgres",
            engine=rds.DatabaseInstanceEngine.postgres(version=rds.PostgresEngineVersion.VER_16_13),
            instance_type=ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
            vpc=vpc,
            vpc_subnets=ec2.SubnetSelection(subnet_type=ec2.SubnetType.PRIVATE_WITH_EGRESS),
            security_groups=[db_sg],
            database_name="costtracker",
            credentials=rds.Credentials.from_generated_secret("postgres"),
            multi_az=is_prod,
            allocated_storage=20,
            storage_encrypted=True,
            backup_retention=Duration.days(14 if is_prod else 1),
            removal_policy=RemovalPolicy.SNAPSHOT if is_prod else RemovalPolicy.DESTROY,
        )

        # ---------- 4. Redis (ElastiCache): private, only app_sg can connect ----------
        redis_sg = ec2.SecurityGroup(self, "RedisSg", vpc=vpc)
        redis_sg.add_ingress_rule(app_sg, ec2.Port.tcp(6379), "app -> redis")
        redis_subnets = elasticache.CfnSubnetGroup(
            self,
            "RedisSubnets",
            description="private subnets",
            subnet_ids=[s.subnet_id for s in vpc.private_subnets],
        )
        redis = elasticache.CfnCacheCluster(
            self,
            "Redis",
            engine="redis",
            cache_node_type="cache.t4g.micro",
            num_cache_nodes=1,
            cache_subnet_group_name=redis_subnets.ref,
            vpc_security_group_ids=[redis_sg.security_group_id],
        )
        redis_url = f"redis://{redis.attr_redis_endpoint_address}:{redis.attr_redis_endpoint_port}"

        # ---------- 5. Queues + topic: work queue, dead-letter queue, fan-out topic ----------
        dlq = sqs.Queue(
            self,
            "MetricsDlq",
            queue_name=f"metrics-ingested-dlq-{stage}",
            retention_period=Duration.days(14),
            encryption=sqs.QueueEncryption.SQS_MANAGED,
        )
        metrics_queue = sqs.Queue(
            self,
            "MetricsQueue",
            queue_name=f"metrics-ingested-{stage}",
            visibility_timeout=Duration.seconds(180),  # at least 6x the Lambda timeout
            dead_letter_queue=sqs.DeadLetterQueue(max_receive_count=5, queue=dlq),
            encryption=sqs.QueueEncryption.SQS_MANAGED,
        )
        cost_events = sns.Topic(self, "CostEvents", topic_name=f"cost-events-{stage}")
        notifications_queue = sqs.Queue(self, "NotificationsQueue", encryption=sqs.QueueEncryption.SQS_MANAGED)
        cost_events.add_subscription(subs.SqsSubscription(notifications_queue, raw_message_delivery=True))

        # ---------- 6. S3 bucket for CSV reports: private, encrypted, HTTPS only ----------
        reports = s3.Bucket(
            self,
            "Reports",
            encryption=s3.BucketEncryption.S3_MANAGED,
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
            enforce_ssl=True,
            versioned=is_prod,
            lifecycle_rules=[
                s3.LifecycleRule(
                    transitions=[s3.Transition(storage_class=s3.StorageClass.INFREQUENT_ACCESS, transition_after=Duration.days(30))],
                    expiration=Duration.days(365),
                )
            ],
            removal_policy=RemovalPolicy.RETAIN if is_prod else RemovalPolicy.DESTROY,
            auto_delete_objects=not is_prod,
        )

        # ---------- 7. Shared config: plain values passed to both API and worker ----------
        common_env = {
            "NODE_ENV": "production",
            "LOG_LEVEL": "info",
            "DB_HOST": db.db_instance_endpoint_address,
            "DB_PORT": db.db_instance_endpoint_port,
            "DB_NAME": "costtracker",
            "DB_USER": "postgres",
            "REDIS_URL": redis_url,
            "MESSAGE_BUS": "sqs",
            "SQS_QUEUE_URL": metrics_queue.queue_url,
            "SQS_DLQ_URL": dlq.queue_url,
            "SNS_TOPIC_ARN": cost_events.topic_arn,
            "STORAGE_DRIVER": "s3",
            "S3_BUCKET": reports.bucket_name,
        }

        # ---------- 8. API on ECS Fargate behind an ALB (containers, no servers to manage) ----------
        cluster = ecs.Cluster(self, "Cluster", vpc=vpc, container_insights_v2=ecs.ContainerInsights.ENABLED)
        api = ecs_patterns.ApplicationLoadBalancedFargateService(
            self,
            "Api",
            cluster=cluster,
            cpu=512,
            memory_limit_mib=1024,
            desired_count=2,
            min_healthy_percent=100,  # rolling deploy never drops below desired count
            security_groups=[app_sg],
            circuit_breaker=ecs.DeploymentCircuitBreaker(rollback=True),  # failed deploy -> auto rollback
            task_image_options=ecs_patterns.ApplicationLoadBalancedTaskImageOptions(
                image=ecs.ContainerImage.from_asset(BACKEND_DIR),  # builds the Dockerfile
                container_port=3000,
                environment={**common_env, "SERVICE_NAME": "cost-tracker-api"},
                secrets={
                    "JWT_SECRET": ecs.Secret.from_secrets_manager(jwt_secret),
                    "DB_PASSWORD": ecs.Secret.from_secrets_manager(db.secret, "password"),
                },
                log_driver=ecs.LogDrivers.aws_logs(stream_prefix="api", log_retention=logs.RetentionDays.ONE_MONTH),
            ),
        )
        api.target_group.configure_health_check(path="/health/ready", healthy_http_codes="200")
        scaling = api.service.auto_scale_task_count(min_capacity=2, max_capacity=6)
        scaling.scale_on_cpu_utilization("Cpu", target_utilization_percent=60)

        # Permissions: CDK writes the IAM policies for these grants (least privilege)
        metrics_queue.grant_send_messages(api.task_definition.task_role)
        cost_events.grant_publish(api.task_definition.task_role)
        reports.grant_read_write(api.task_definition.task_role)

        # ---------- 9. Worker on Lambda, triggered by the SQS queue ----------
        worker = lambda_nodejs.NodejsFunction(
            self,
            "Worker",
            entry=os.path.join(BACKEND_DIR, "src", "lambda", "sqs-handler.ts"),
            project_root=BACKEND_DIR,
            deps_lock_file_path=os.path.join(BACKEND_DIR, "package-lock.json"),
            runtime=lambda_.Runtime.NODEJS_22_X,
            architecture=lambda_.Architecture.ARM_64,
            memory_size=512,
            timeout=Duration.seconds(30),
            vpc=vpc,
            vpc_subnets=ec2.SubnetSelection(subnet_type=ec2.SubnetType.PRIVATE_WITH_EGRESS),
            security_groups=[app_sg],
            environment={
                **common_env,
                "SERVICE_NAME": "cost-tracker-worker",
                "JWT_SECRET_ARN": jwt_secret.secret_arn,
                "DB_SECRET_ARN": db.secret.secret_arn,
            },
            log_group=logs.LogGroup(
                self, "WorkerLogs", retention=logs.RetentionDays.ONE_MONTH, removal_policy=RemovalPolicy.DESTROY
            ),
            bundling=lambda_nodejs.BundlingOptions(
                minify=True,
                source_map=True,
                external_modules=[
                    "pg-native", "kerberos", "snappy", "@mongodb-js/zstd", "mongodb-client-encryption",
                    "gcp-metadata", "socks", "aws4", "@aws-sdk/credential-providers",
                ],
            ),
        )
        # batch of 10; failed messages are reported individually, not the whole batch
        worker.add_event_source(
            lambda_events.SqsEventSource(metrics_queue, batch_size=10, report_batch_item_failures=True, max_concurrency=5)
        )
        cost_events.grant_publish(worker)
        jwt_secret.grant_read(worker)
        db.secret.grant_read(worker)

        # ---------- 10. Alarms: DLQ not empty, API 5xx, queue too old ----------
        alarm_topic = sns.Topic(self, "Alarms")
        dlq_alarm = cloudwatch.Alarm(
            self,
            "DlqNotEmpty",
            alarm_description="Events are failing permanently. See docs/runbooks/dlq-not-empty.md",
            metric=dlq.metric_approximate_number_of_messages_visible(period=Duration.minutes(1)),
            threshold=1,
            evaluation_periods=1,
            comparison_operator=cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        )
        api_5xx = cloudwatch.Alarm(
            self,
            "Api5xx",
            alarm_description="API 5xx rate high. See docs/runbooks/api-5xx.md",
            metric=api.load_balancer.metrics.http_code_target(elbv2.HttpCodeTarget.TARGET_5XX_COUNT, period=Duration.minutes(5)),
            threshold=10,
            evaluation_periods=2,
        )
        queue_age = cloudwatch.Alarm(
            self,
            "QueueBacklog",
            alarm_description="Oldest message older than 5 min: worker is behind",
            metric=metrics_queue.metric_approximate_age_of_oldest_message(period=Duration.minutes(1)),
            threshold=300,
            evaluation_periods=3,
        )
        for alarm in (dlq_alarm, api_5xx, queue_age):
            alarm.add_alarm_action(cw_actions.SnsAction(alarm_topic))

        CfnOutput(self, "ApiUrl", value=f"http://{api.load_balancer.load_balancer_dns_name}")
        CfnOutput(self, "MetricsQueueUrl", value=metrics_queue.queue_url)
        CfnOutput(self, "ReportsBucket", value=reports.bucket_name)
