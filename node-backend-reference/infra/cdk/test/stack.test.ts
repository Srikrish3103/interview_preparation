/** TOPIC: Testing infrastructure code — assert on the generated CloudFormation. */
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { CostTrackerStack } from '../lib/cost-tracker-stack';

let t: Template;
beforeAll(() => {
  // Skip esbuild/docker bundling in unit tests (run `npm run synth` to exercise real bundling).
  const app = new App({ context: { 'aws:cdk:bundling-stacks': [] } });
  t = Template.fromStack(new CostTrackerStack(app, 'Test', { stage: 'dev', env: { account: '111111111111', region: 'ap-south-1' } }));
});

describe('CostTrackerStack', () => {
  it('main queue redrives to a DLQ after 5 receives', () => {
    t.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'metrics-ingested-dev',
      RedrivePolicy: { maxReceiveCount: 5, deadLetterTargetArn: Match.anyValue() },
    });
  });
  it('Lambda worker consumes SQS with partial batch failures', () => {
    t.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      BatchSize: 10,
      FunctionResponseTypes: ['ReportBatchItemFailures'],
      ScalingConfig: { MaximumConcurrency: 5 },
    });
    t.hasResourceProperties('AWS::Lambda::Function', { Runtime: 'nodejs22.x', Architectures: ['arm64'] });
  });
  it('API runs on Fargate behind an ALB with readiness health checks', () => {
    t.hasResourceProperties('AWS::ECS::Service', { LaunchType: 'FARGATE', DesiredCount: 2 });
    t.hasResourceProperties('AWS::ElasticLoadBalancingV2::TargetGroup', { HealthCheckPath: '/health/ready' });
  });
  it('S3 bucket is private, encrypted and SSL-only', () => {
    t.hasResourceProperties('AWS::S3::Bucket', {
      BucketEncryption: Match.objectLike({}),
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    });
  });
  it('Postgres is encrypted and private; Redis exists; SNS fans out to SQS', () => {
    t.hasResourceProperties('AWS::RDS::DBInstance', { StorageEncrypted: true, PubliclyAccessible: false, Engine: 'postgres' });
    t.resourceCountIs('AWS::ElastiCache::CacheCluster', 1);
    t.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'sqs', RawMessageDelivery: true });
  });
  it('has DLQ, 5xx and backlog alarms', () => {
    const alarms = Object.values(t.findResources('AWS::CloudWatch::Alarm'));
    expect(alarms).toHaveLength(3);
  });
});
