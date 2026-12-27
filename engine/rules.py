from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any, Dict, Optional

# The built-in master is a versioned program asset (not a user-imported .docx).
# Keep the TypeScript UI and Python export engine on this single source of truth.
DEFAULT_PRESET_PATH = Path(__file__).with_name("default_preset.json")
with DEFAULT_PRESET_PATH.open("r", encoding="utf-8") as _f:
    _DEFAULT_RULES: Dict[str, Any] = json.load(_f)


def default_md_to_word_rules() -> Dict[str, Any]:
    """Return a fresh copy of the program-generated default master preset."""
    return copy.deepcopy(_DEFAULT_RULES)


def deep_merge(base: Dict[str, Any], override: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not override:
        return dict(base)
    out = dict(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out
