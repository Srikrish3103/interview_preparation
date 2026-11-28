# Cost tracker infrastructure — Python version

Same AWS stack as `infra/cdk` (TypeScript), written in Python with AWS CDK.
Read `cost_tracker_stack.py` top to bottom: each numbered section builds one AWS piece.

## Setup (once)
```bash
cd node-backend-reference/infra/cdk-python
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
npm install -g aws-cdk        # the `cdk` command still needs Node
```

## Commands
```bash
python -m pytest -q           # tests check the generated template (no AWS account needed)
cdk synth                     # writes CloudFormation to cdk.out/
cdk diff                      # what would change in your AWS account
cdk deploy                    # creates the resources (costs money)
cdk destroy                   # deletes them
```

For `cdk deploy`, set `AWS_PROFILE` or run `aws configure`, then run `cdk bootstrap` once per account and region.
