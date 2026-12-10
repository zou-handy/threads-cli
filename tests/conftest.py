"""Shared pytest fixtures isolating tests from real user config and env vars."""

from __future__ import annotations

from pathlib import Path

import pytest


@pytest.fixture(autouse=True)
def isolated_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    """Prevent tests from reading or mutating any host config, session, or proxy env."""
    cfg_root = tmp_path / "xdg-config"
    data_root = tmp_path / "xdg-data"
    cfg_root.mkdir(parents=True, exist_ok=True)
    data_root.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("XDG_CONFIG_HOME", str(cfg_root))
    monkeypatch.setenv("XDG_DATA_HOME", str(data_root))
    for key in (
        "THREADS_CLI_CONFIG_DIR",
        "THREADS_CLI_DATA_DIR",
        "THREADS_CLI_ARCHIVE_DB",
        "THREADS_CLI_SESSION_FILE",
        "THREADS_SESSION_STRING",
        "THREADS_CLI_CLIPBOARD_CMD",
        "THREADS_CLI_PROXY",
        "THREADS_CLI_RERANK_URL",
        "THREADS_CLI_RERANK_MODEL",
        "GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "SILICONFLOW_API_KEY",
        "RERANK_API_KEY",
        "JINA_API_KEY",
        "COHERE_API_KEY",
        "RERANK_BASE_URL",
        "OUTPUT",
    ):
        monkeypatch.delenv(key, raising=False)
    return cfg_root


@pytest.fixture
def fixtures_dir() -> Path:
    return Path(__file__).resolve().parent / "fixtures"
