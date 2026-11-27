#!/usr/bin/env python3
"""
Entry point. `cdk synth` runs this file and turns the stack into CloudFormation.
With AWS credentials set, account/region are filled in; without them the stack still synthesizes offline.
"""

import os

import bundling_env  # noqa: F401  (must load before aws_cdk)
import aws_cdk as cdk

from cost_tracker_stack import CostTrackerStack

app = cdk.App()
env = (
    cdk.Environment(account=os.environ["CDK_DEFAULT_ACCOUNT"], region=os.environ.get("CDK_DEFAULT_REGION", "ap-south-1"))
    if os.environ.get("CDK_DEFAULT_ACCOUNT")
    else None
)
CostTrackerStack(app, "CostTracker-dev", stage="dev", env=env)
app.synth()
