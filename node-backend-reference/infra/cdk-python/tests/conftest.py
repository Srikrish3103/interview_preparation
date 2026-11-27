"""Loaded by pytest before any test module. Sets up PATH for esbuild before aws_cdk is imported."""

import os
import sys

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.abspath(os.path.join(HERE, "..")))

import bundling_env  # noqa: E402,F401  (must run before aws_cdk is imported)
