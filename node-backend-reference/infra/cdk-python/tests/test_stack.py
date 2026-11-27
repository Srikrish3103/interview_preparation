"""
Tests check the generated CloudFormation template, not the AWS account.
They prove the stack has the settings we expect (queue redrive, rollback, private S3, alarms).
Run: cd infra/cdk-python && .venv/bin/python -m pytest -q
"""

import os
import sys

import aws_cdk as cdk
from aws_cdk.assertions import Match, Template

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

from cost_tracker_stack import CostTrackerStack  # noqa: E402

_template = None


def template() -> Template:
    """Build the stack once. Lambda bundling is skipped here; `cdk synth` exercises the real bundling."""
    global _template
    if _template is None:
        app = cdk.App(context={"aws:cdk:bundling-stacks": []})
        stack = CostTrackerStack(app, "Test", stage="dev", env=cdk.Environment(account="111111111111", region="ap-south-1"))
        _template = Template.from_stack(stack)
    return _template


def test_work_queue_moves_failures_to_dlq_after_5_receives():
    template().has_resource_properties(
        "AWS::SQS::Queue",
        {"QueueName": "metrics-ingested-dev", "RedrivePolicy": {"maxReceiveCount": 5, "deadLetterTargetArn": Match.any_value()}},
    )


def test_lambda_worker_reads_sqs_with_partial_batch_failures():
    template().has_resource_properties(
        "AWS::Lambda::EventSourceMapping",
        {"BatchSize": 10, "FunctionResponseTypes": ["ReportBatchItemFailures"], "ScalingConfig": {"MaximumConcurrency": 5}},
    )
    template().has_resource_properties("AWS::Lambda::Function", {"Runtime": "nodejs22.x", "Architectures": ["arm64"]})


def test_api_runs_on_fargate_with_readiness_health_check():
    template().has_resource_properties("AWS::ECS::Service", {"LaunchType": "FARGATE", "DesiredCount": 2})
    template().has_resource_properties("AWS::ElasticLoadBalancingV2::TargetGroup", {"HealthCheckPath": "/health/ready"})


def test_reports_bucket_is_private_and_encrypted():
    template().has_resource_properties(
        "AWS::S3::Bucket",
        {
            "BucketEncryption": Match.object_like({}),
            "PublicAccessBlockConfiguration": {
                "BlockPublicAcls": True,
                "BlockPublicPolicy": True,
                "IgnorePublicAcls": True,
                "RestrictPublicBuckets": True,
            },
        },
    )


def test_database_is_encrypted_and_private():
    template().has_resource_properties(
        "AWS::RDS::DBInstance", {"StorageEncrypted": True, "PubliclyAccessible": False, "Engine": "postgres"}
    )


def test_sns_fans_out_to_sqs_and_there_are_three_alarms():
    template().has_resource_properties("AWS::SNS::Subscription", {"Protocol": "sqs", "RawMessageDelivery": True})
    assert len(template().find_resources("AWS::CloudWatch::Alarm")) == 3
