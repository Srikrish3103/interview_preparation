#!/bin/sh
# Creates the same SQS/SNS/S3 resources as infra/cdk, but inside LocalStack for local dev.
set -e
awslocal sqs create-queue --queue-name metrics-ingested-dlq
DLQ_ARN=$(awslocal sqs get-queue-attributes --queue-url http://localhost:4566/000000000000/metrics-ingested-dlq \
  --attribute-names QueueArn --query 'Attributes.QueueArn' --output text)
awslocal sqs create-queue --queue-name metrics-ingested \
  --attributes "{\"VisibilityTimeout\":\"60\",\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"$DLQ_ARN\\\",\\\"maxReceiveCount\\\":\\\"5\\\"}\"}"
awslocal sns create-topic --name cost-events
awslocal s3 mb s3://cost-reports
echo "LocalStack resources ready"
