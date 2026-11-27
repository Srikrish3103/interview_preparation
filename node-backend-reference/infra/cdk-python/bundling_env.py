"""
Import this BEFORE aws_cdk. CDK starts a helper process the first time aws_cdk is imported,
and that process copies PATH at start. So PATH must include the local esbuild before that import.
esbuild bundles the Lambda locally (no Docker needed) when it is on PATH.
"""

import os

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "apps", "backend"))
ESBUILD_BIN = os.path.join(BACKEND_DIR, "node_modules", ".bin")
if os.path.isdir(ESBUILD_BIN):
    os.environ["PATH"] = ESBUILD_BIN + os.pathsep + os.environ.get("PATH", "")
