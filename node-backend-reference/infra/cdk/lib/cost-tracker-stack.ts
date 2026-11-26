/**
 * Production-shaped AWS architecture for the cost tracker:
 *
 *   Internet -> ALB -> ECS Fargate (API, 2-6 tasks, autoscaled)
 *                         |-> RDS PostgreSQL (private subnet)
 *                         |-> ElastiCache Redis (private subnet)
 *                         |-> SQS metrics-ingested ---> Lambda worker (serverless) ---> RDS
 *                         |        \-- after 5 receives --> SQS DLQ --> CloudWatch alarm
 *                         |-> S3 reports bucket
 *   Lambda -> SNS cost-events -> (fan-out) SQS notifications queue, email, other services...
 */
import * as path from 'node:path';
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cwActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecsPatterns from 'aws-cdk-lib/aws-ecs-patterns';
import * as elasticache from 'aws-cdk-lib/aws-elasticache';
import { HttpCodeTarget } from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as lambdaNode from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secrets from 'aws-cdk-lib/aws-secretsmanager';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subs from 'aws-cdk-lib/aws-sns-subscriptions';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';

export interface CostTrackerStackProps extends StackProps {
  stage: 'dev' | 'prod';
}

const BACKEND_DIR = path.join(__dirname, '..', '..', '..', 'apps', 'backend');

export class CostTrackerStack extends Stack {
  constructor(scope: Construct, id: string, props: CostTrackerStackProps) {
    super(scope, id, props);
    const isProd = props.stage === 'prod';

    // ---------- Network ----------
    const vpc = new ec2.Vpc(this, 'Vpc', { maxAzs: 2, natGateways: 1 });
    const appSg = new ec2.SecurityGroup(this, 'AppSg', { vpc, description: 'API tasks + worker Lambda' });

    // ---------- Secrets (never put secrets in env vars in plain text) ----------
    const jwtSecret = new secrets.Secret(this, 'JwtSecret', {
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
    });

    // ---------- PostgreSQL (RDS) ----------
    const dbSg = new ec2.SecurityGroup(this, 'DbSg', { vpc });
    dbSg.addIngressRule(appSg, ec2.Port.tcp(5432), 'app -> postgres');
    const db = new rds.DatabaseInstance(this, 'Postgres', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16_13 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [dbSg],
      databaseName: 'costtracker',
      credentials: rds.Credentials.fromGeneratedSecret('postgres'),
      multiAz: isProd,
      allocatedStorage: 20,
      storageEncrypted: true,
      backupRetention: Duration.days(isProd ? 14 : 1),
      removalPolicy: isProd ? RemovalPolicy.SNAPSHOT : RemovalPolicy.DESTROY,
    });

    // ---------- Redis (ElastiCache) ----------
    const redisSg = new ec2.SecurityGroup(this, 'RedisSg', { vpc });
    redisSg.addIngressRule(appSg, ec2.Port.tcp(6379), 'app -> redis');
    const redisSubnets = new elasticache.CfnSubnetGroup(this, 'RedisSubnets', {
      description: 'private subnets',
      subnetIds: vpc.privateSubnets.map((s) => s.subnetId),
    });
    const redis = new elasticache.CfnCacheCluster(this, 'Redis', {
      engine: 'redis',
      cacheNodeType: 'cache.t4g.micro',
      numCacheNodes: 1,
      cacheSubnetGroupName: redisSubnets.ref,
      vpcSecurityGroupIds: [redisSg.securityGroupId],
    });
    const redisUrl = `redis://${redis.attrRedisEndpointAddress}:${redis.attrRedisEndpointPort}`;

    // ---------- Messaging: SQS + DLQ, SNS fan-out ----------
    const dlq = new sqs.Queue(this, 'MetricsDlq', {
      queueName: `metrics-ingested-dlq-${props.stage}`,
      retentionPeriod: Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
    });
    const metricsQueue = new sqs.Queue(this, 'MetricsQueue', {
      queueName: `metrics-ingested-${props.stage}`,
      visibilityTimeout: Duration.seconds(180), // >= 6x Lambda timeout is AWS guidance
      deadLetterQueue: { queue: dlq, maxReceiveCount: 5 },
      encryption: sqs.QueueEncryption.SQS_MANAGED,
    });
    const costEvents = new sns.Topic(this, 'CostEvents', { topicName: `cost-events-${props.stage}` });
    const notificationsQueue = new sqs.Queue(this, 'NotificationsQueue', { encryption: sqs.QueueEncryption.SQS_MANAGED });
    costEvents.addSubscription(new subs.SqsSubscription(notificationsQueue, { rawMessageDelivery: true }));

    // ---------- S3 reports bucket ----------
    const reports = new s3.Bucket(this, 'Reports', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: isProd,
      lifecycleRules: [
        { transitions: [{ storageClass: s3.StorageClass.INFREQUENT_ACCESS, transitionAfter: Duration.days(30) }], expiration: Duration.days(365) },
      ],
      removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProd,
    });

    // ---------- Shared runtime config ----------
    const commonEnv: Record<string, string> = {
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
      DB_HOST: db.dbInstanceEndpointAddress,
      DB_PORT: db.dbInstanceEndpointPort,
      DB_NAME: 'costtracker',
      DB_USER: 'postgres',
      REDIS_URL: redisUrl,
      MESSAGE_BUS: 'sqs',
      SQS_QUEUE_URL: metricsQueue.queueUrl,
      SQS_DLQ_URL: dlq.queueUrl,
      SNS_TOPIC_ARN: costEvents.topicArn,
      STORAGE_DRIVER: 's3',
      S3_BUCKET: reports.bucketName,
    };

    // ---------- API on ECS Fargate behind an ALB ----------
    const cluster = new ecs.Cluster(this, 'Cluster', { vpc, containerInsightsV2: ecs.ContainerInsights.ENABLED });
    const api = new ecsPatterns.ApplicationLoadBalancedFargateService(this, 'Api', {
      cluster,
      cpu: 512,
      memoryLimitMiB: 1024,
      desiredCount: 2,
      minHealthyPercent: 100, // rolling deploy never drops below desired count
      securityGroups: [appSg],
      circuitBreaker: { rollback: true }, // failed deploy -> automatic rollback
      taskImageOptions: {
        image: ecs.ContainerImage.fromAsset(BACKEND_DIR),
        containerPort: 3000,
        environment: { ...commonEnv, SERVICE_NAME: 'cost-tracker-api' },
        secrets: {
          JWT_SECRET: ecs.Secret.fromSecretsManager(jwtSecret),
          DB_PASSWORD: ecs.Secret.fromSecretsManager(db.secret!, 'password'),
        },
        logDriver: ecs.LogDrivers.awsLogs({ streamPrefix: 'api', logRetention: logs.RetentionDays.ONE_MONTH }),
      },
    });
    api.targetGroup.configureHealthCheck({ path: '/health/ready', healthyHttpCodes: '200' });
    const scaling = api.service.autoScaleTaskCount({ minCapacity: 2, maxCapacity: 6 });
    scaling.scaleOnCpuUtilization('Cpu', { targetUtilizationPercent: 60 });
    metricsQueue.grantSendMessages(api.taskDefinition.taskRole);
    costEvents.grantPublish(api.taskDefinition.taskRole);
    reports.grantReadWrite(api.taskDefinition.taskRole);

    // ---------- Worker as Lambda (serverless) triggered by SQS ----------
    const worker = new lambdaNode.NodejsFunction(this, 'Worker', {
      entry: path.join(BACKEND_DIR, 'src', 'lambda', 'sqs-handler.ts'),
      projectRoot: BACKEND_DIR,
      depsLockFilePath: path.join(BACKEND_DIR, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.seconds(30),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [appSg],
      environment: { ...commonEnv, SERVICE_NAME: 'cost-tracker-worker', JWT_SECRET_ARN: jwtSecret.secretArn, DB_SECRET_ARN: db.secret!.secretArn },
      logGroup: new logs.LogGroup(this, 'WorkerLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
      bundling: {
        minify: true,
        sourceMap: true,
        // optional native/peer deps of pg, mongodb, kafkajs that are never used here
        externalModules: ['pg-native', 'kerberos', 'snappy', '@mongodb-js/zstd', 'mongodb-client-encryption', 'gcp-metadata', 'socks', 'aws4', '@aws-sdk/credential-providers'],
      },
    });
    worker.addEventSource(new SqsEventSource(metricsQueue, { batchSize: 10, reportBatchItemFailures: true, maxConcurrency: 5 }));
    costEvents.grantPublish(worker);
    jwtSecret.grantRead(worker);
    db.secret!.grantRead(worker);

    // ---------- Monitoring / alerting ----------
    const alarmTopic = new sns.Topic(this, 'Alarms');
    const dlqAlarm = new cloudwatch.Alarm(this, 'DlqNotEmpty', {
      alarmDescription: 'Events are failing permanently. See docs/runbooks/dlq-not-empty.md',
      metric: dlq.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(1) }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });
    const api5xx = new cloudwatch.Alarm(this, 'Api5xx', {
      alarmDescription: 'API 5xx rate high. See docs/runbooks/api-5xx.md',
      metric: api.loadBalancer.metrics.httpCodeTarget(HttpCodeTarget.TARGET_5XX_COUNT, { period: Duration.minutes(5) }),
      threshold: 10,
      evaluationPeriods: 2,
    });
    const queueAge = new cloudwatch.Alarm(this, 'QueueBacklog', {
      alarmDescription: 'Oldest message older than 5 min: worker is behind',
      metric: metricsQueue.metricApproximateAgeOfOldestMessage({ period: Duration.minutes(1) }),
      threshold: 300,
      evaluationPeriods: 3,
    });
    for (const a of [dlqAlarm, api5xx, queueAge]) a.addAlarmAction(new cwActions.SnsAction(alarmTopic));

    new CfnOutput(this, 'ApiUrl', { value: `http://${api.loadBalancer.loadBalancerDnsName}` });
    new CfnOutput(this, 'MetricsQueueUrl', { value: metricsQueue.queueUrl });
    new CfnOutput(this, 'ReportsBucket', { value: reports.bucketName });
  }
}

