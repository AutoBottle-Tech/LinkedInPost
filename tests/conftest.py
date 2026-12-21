import os
import sys

# Make the repo root importable (linkedin_bot, linkedin_d1, scheduler, setup ...) however pytest is invoked.
# linkedin_bot imports the Google client libraries lazily, so no stubs are needed for the unit tests.
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
