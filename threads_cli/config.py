"""XDG configuration and YAML config loader for threads-cli."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import yaml

from .constants import (
    AUTH_DEFAULT_PAGES,
    AUTH_MAX_PAGES_CAP,
    AUTH_MIN_DELAY,
    DEFAULT_TIMEOUT,
    PUBLIC_DEFAULT_DELAY,
)

DEFAULT_CONFIG: dict[str, Any] = {
    "rateLimit": {
        "publicDelay": PUBLIC_DEFAULT_DELAY,
        "authDelay": AUTH_MIN_DELAY,
        "defaultSavedPages": AUTH_DEFAULT_PAGES,
        "maxSavedPages": AUTH_MAX_PAGES_CAP,
        "timeout": DEFAULT_TIMEOUT,
    },
    "display": {
        "output": "auto",
        "compact": False,
    },
}


def get_config_dir() -> Path:
    """Resolve config directory using THREADS_CLI_CONFIG_DIR -> XDG_CONFIG_HOME -> ~/.config."""
    override = os.environ.get("THREADS_CLI_CONFIG_DIR", "").strip()
    if override:
        return Path(override).expanduser()
    xdg = os.environ.get("XDG_CONFIG_HOME", "").strip()
    if xdg:
        return Path(xdg).expanduser() / "threads-cli"
    return Path.home() / ".config" / "threads-cli"


def get_session_path(explicit_path: str | None = None) -> Path:
    """Resolve session.json path with explicit override and env fallback."""
    if explicit_path and explicit_path.strip():
        return Path(explicit_path.strip()).expanduser()
    env_file = os.environ.get("THREADS_CLI_SESSION_FILE", "").strip()
    if env_file:
        return Path(env_file).expanduser()
    return get_config_dir() / "session.json"


def get_config_file_path(explicit_path: str | None = None) -> Path:
    if explicit_path and explicit_path.strip():
        return Path(explicit_path.strip()).expanduser()
    return get_config_dir() / "config.yaml"


def get_data_dir() -> Path:
    """Resolve local data directory using THREADS_CLI_DATA_DIR -> XDG_DATA_HOME -> ~/.local/share."""
    override = os.environ.get("THREADS_CLI_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser()
    xdg_data = os.environ.get("XDG_DATA_HOME", "").strip()
    if xdg_data:
        return Path(xdg_data).expanduser() / "threads-cli"
    return Path.home() / ".local" / "share" / "threads-cli"


def get_archive_db_path(explicit_path: str | None = None) -> Path:
    """Resolve SQLite archive DB path with explicit override and env fallback."""
    if explicit_path and explicit_path.strip():
        return Path(explicit_path.strip()).expanduser()
    env_db = os.environ.get("THREADS_CLI_ARCHIVE_DB", "").strip()
    if env_db:
        return Path(env_db).expanduser()
    return get_data_dir() / "archive.db"


def _deep_merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    merged: dict[str, Any] = {}
    for key, val in base.items():
        merged[key] = dict(val) if isinstance(val, dict) else val
    for key, val in override.items():
        if isinstance(val, dict) and isinstance(merged.get(key), dict):
            merged[key] = _deep_merge(merged[key], val)
        else:
            merged[key] = val
    return merged


def _coerce_float(value: Any, default: float, minimum: float) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return default
    return max(minimum, parsed)


def _coerce_int(value: Any, default: int, minimum: int, maximum: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(minimum, min(maximum, parsed))


def load_config(config_path: str | None = None) -> dict[str, Any]:
    """Load and normalize threads-cli YAML configuration."""
    path = get_config_file_path(config_path)
    user_data: dict[str, Any] = {}
    if path.is_file():
        try:
            loaded = yaml.safe_load(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                user_data = loaded
        except Exception:
            user_data = {}

    cfg = _deep_merge(DEFAULT_CONFIG, user_data)
    rl = cfg["rateLimit"]
    rl["publicDelay"] = _coerce_float(rl.get("publicDelay"), PUBLIC_DEFAULT_DELAY, 0.2)
    rl["authDelay"] = _coerce_float(rl.get("authDelay"), AUTH_MIN_DELAY, AUTH_MIN_DELAY)
    rl["maxSavedPages"] = _coerce_int(
        rl.get("maxSavedPages"), AUTH_MAX_PAGES_CAP, 1, AUTH_MAX_PAGES_CAP
    )
    rl["defaultSavedPages"] = _coerce_int(
        rl.get("defaultSavedPages"), AUTH_DEFAULT_PAGES, 1, rl["maxSavedPages"]
    )
    rl["timeout"] = _coerce_int(rl.get("timeout"), DEFAULT_TIMEOUT, 5, 60)

    disp = cfg["display"]
    output_mode = str(disp.get("output", "auto")).strip().lower()
    if output_mode not in ("auto", "rich", "yaml", "json"):
        output_mode = "auto"
    disp["output"] = output_mode
    disp["compact"] = bool(disp.get("compact", False))
    return cfg
