from __future__ import annotations

import importlib.util
import subprocess
import sys

from .constants import FEATURES_YAML, ROOT
from .utils import warn

_GENERATOR = ROOT / 'scripts' / 'generate_features.py'


def load_features_map() -> dict[str, bool]:
    """Feature flags from features.yaml, using the same defaults/validation as scripts/generate_features.py."""
    if not _GENERATOR.is_file():
        return {}
    try:
        spec = importlib.util.spec_from_file_location('generate_features', _GENERATOR)
        if spec is None or spec.loader is None:
            return {}
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module.load_feature_map(FEATURES_YAML)
    except (SystemExit, Exception) as exc:  # PyYAML missing, bad yaml, ...
        warn('features.yaml', f'could not load feature flags: {exc}')
        return {}


def run_generate_features_script() -> None:
    if not _GENERATOR.is_file():
        return
    try:
        subprocess.run([sys.executable, str(_GENERATOR)], cwd=str(ROOT), check=True)
    except (subprocess.CalledProcessError, OSError) as exc:
        warn('generate_features.py', f'could not refresh feature flags: {exc}')
