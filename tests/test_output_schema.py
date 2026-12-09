"""Structured output schema, non-TTY YAML default, compact mode, Markdown export, and SDK tests."""

from __future__ import annotations

import json
from pathlib import Path
from unittest import mock

import yaml
from click.testing import CliRunner

import threads_cli
from threads_cli.cli import cli
from threads_cli.models import PageResult
from threads_cli.parser import extract_saved_media_from_html


def test_lazy_pep562_exports() -> None:
    assert isinstance(threads_cli.__version__, str)
    assert "ThreadsClient" in threads_cli.__all__
    client_cls = threads_cli.ThreadsClient
    assert client_cls.__name__ == "ThreadsClient"


def test_error_envelope_when_session_missing_json_and_yaml() -> None:
    runner = CliRunner()

    r_json = runner.invoke(cli, ["saved", "--json"])
    assert r_json.exit_code == 3
    err_json = json.loads(r_json.output)
    assert err_json["ok"] is False
    assert err_json["schema_version"] == "1"
    assert err_json["error"]["code"] == "not_authenticated"

    # Non-TTY default emits YAML error envelope automatically
    r_yaml = runner.invoke(cli, ["saved"])
    assert r_yaml.exit_code == 3
    err_yaml = yaml.safe_load(r_yaml.output)
    assert err_yaml["ok"] is False
    assert err_yaml["schema_version"] == "1"
    assert err_yaml["error"]["code"] == "not_authenticated"


def test_saved_json_yaml_compact_md_and_out_file(fixtures_dir: Path, tmp_path: Path) -> None:
    html = (fixtures_dir / "saved_ssr_sample.html").read_text(encoding="utf-8")
    groups, pinfo = extract_saved_media_from_html(html)
    fake_page = PageResult(
        groups=groups,
        next_cursor=pinfo.get("end_cursor"),
        has_next_page=bool(pinfo.get("has_next_page")),
    )
    runner = CliRunner()

    with mock.patch("threads_cli.commands.saved.ThreadsClient.fetch_saved", return_value=fake_page):
        # 1. --json full envelope
        r_json = runner.invoke(cli, ["saved", "--limit", "2", "--json"])
        assert r_json.exit_code == 0, r_json.output
        env_json = json.loads(r_json.output)
        assert env_json["ok"] is True
        assert env_json["schema_version"] == "1"
        assert env_json["pagination"]["nextCursor"] == "CURSOR_PAGE_2_OPAQUE"
        assert len(env_json["data"]) == 2
        assert env_json["data"][0]["code"] == "SYNTH_SAVED_01"
        assert env_json["data"][0]["username"] == "alice_dev"

        # 2. Non-TTY default + -c compact emits YAML compact projection
        r_compact = runner.invoke(cli, ["saved", "--limit", "2", "-c"])
        assert r_compact.exit_code == 0, r_compact.output
        env_yaml = yaml.safe_load(r_compact.output)
        assert env_yaml["ok"] is True
        assert env_yaml["data"][0]["author"] == "alice_dev"
        assert "fullName" not in env_yaml["data"][0]

        # 3. --md --out writes clean Markdown without wide tables
        out_md = tmp_path / "out" / "saved.md"
        r_md = runner.invoke(cli, ["saved", "--limit", "2", "--md", "--out", str(out_md)])
        assert r_md.exit_code == 0, r_md.output
        md_text = out_md.read_text(encoding="utf-8")
        assert "## 1. @alice_dev" in md_text
        assert "| --- |" not in md_text


def test_doctor_and_completion_outputs() -> None:
    runner = CliRunner()
    r_doc = runner.invoke(cli, ["doctor", "--json"])
    assert r_doc.exit_code == 0, r_doc.output
    doc = json.loads(r_doc.output)
    assert doc["ok"] is True
    assert doc["schema_version"] == "1"
    check_names = {c["name"] for c in doc["data"]["checks"]}
    assert {"cli_version", "curl_cffi", "config_dir", "session_file"} <= check_names

    r_comp = runner.invoke(cli, ["completion", "bash"])
    assert r_comp.exit_code == 0
    assert "_THREADS_COMPLETE" in r_comp.output
