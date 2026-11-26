#!/usr/bin/env node
/**
 * TOPIC: Infrastructure as Code with AWS CDK (TypeScript -> CloudFormation).
 *   npx cdk synth   -> generates CloudFormation templates in cdk.out/
 *   npx cdk diff    -> shows what would change (like a PR for infra)
 *   npx cdk deploy  -> creates/updates the CloudFormation stack
 */
import { App } from 'aws-cdk-lib';
import { CostTrackerStack } from '../lib/cost-tracker-stack';

const app = new App();
new CostTrackerStack(app, 'CostTracker-dev', {
  // With AWS credentials, CDK fills account/region; without them the stack is env-agnostic (synth works offline).
  env: process.env.CDK_DEFAULT_ACCOUNT
    ? { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? 'ap-south-1' }
    : undefined,
  stage: 'dev',
});
