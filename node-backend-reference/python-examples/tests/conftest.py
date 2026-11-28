import sys
from pathlib import Path

# Let tests import the example modules (their file names start with digits, so use importlib in tests)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
