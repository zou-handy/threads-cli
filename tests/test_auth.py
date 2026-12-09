"""Multi-format session parsing, import/status/clear CLI, and XDG isolation tests."""

from __future__ import annotations

import json
from pathlib import Path
from unittest import mock

import pytest
from click.testing import CliRunner

from threads_cli.auth import parse_session_payload, save_session_file
from threads_cli.cli import cli
from threads_cli.exceptions import AuthenticationError


def test_parse_all_supported_session_formats() -> None:
    # 1. JSON array
    arr = json.dumps(
        [
            {"name": "sessionid", "value": "S1", "domain": ".threads.com", "expirationDate": 1900000000, "httpOnly": True, "secure": True},
            {"name": "csrftoken", "value": "C1", "domain": ".threads.com", "expirationDate": 1900000000},
            {"name": "other_site", "value": "X", "domain": ".example.com"},
        ]
    )
    p_arr = parse_session_payload(arr)
    assert p_arr["source_format"] == "json_session_array"
    assert {e["name"] for e in p_arr["entries"]} == {"sessionid", "csrftoken"}

    # 2. Playwright storage_state
    storage = json.dumps(
        {
            "cookies": [
                {"name": "sessionid", "value": "S2", "domain": ".threads.com"},
                {"name": "csrftoken", "value": "C2", "domain": ".threads.com"},
            ]
        }
    )
    p_st = parse_session_payload(storage)
    assert p_st["source_format"] == "json_storage_state"

    # 3. Netscape TSV with #HttpOnly_
    netscape = (
        "# Netscape HTTP Cookie File\n"
        "#HttpOnly_.threads.com\tTRUE\t/\tTRUE\t1900000000\tsessionid\tS3\n"
        ".threads.com\tTRUE\t/\tTRUE\t1900000000\tcsrftoken\tC3\n"
    )
    p_net = parse_session_payload(netscape)
    assert p_net["source_format"] == "netscape_tsv"
    sess_entry = next(e for e in p_net["entries"] if e["name"] == "sessionid")
    assert sess_entry["httpOnly"] is True

    # 4. Header string
    p_hdr = parse_session_payload("Cookie: sessionid=S4; csrftoken=C4; ds_user_id=999")
    assert p_hdr["source_format"] == "header_session_string"
    assert len(p_hdr["entries"]) == 3

    # 5. cURL command
    p_curl = parse_session_payload("curl 'https://www.threads.com/saved' -H 'Cookie: sessionid=S5; csrftoken=C5'")
    assert p_curl["source_format"] == "curl_command"

    # 6. Env KV
    p_env = parse_session_payload("export THREADS_SESSION_ID='S6'\nTHREADS_CSRF_TOKEN=C6\n")
    assert p_env["source_format"] == "env_kv"


def test_normalized_session_preserves_original_format_and_timestamp(tmp_path: Path) -> None:
    target = tmp_path / "session.json"
    first = parse_session_payload(
        json.dumps([{"name": "sessionid", "value": "S1", "domain": ".threads.com"}, {"name": "csrftoken", "value": "C1", "domain": ".threads.com"}])
    )
    first["imported_at_utc"] = "2026-12-09T09:55:16Z"
    save_session_file(first, target)

    reloaded = parse_session_payload(target.read_text(encoding="utf-8"))
    assert reloaded["source_format"] == "json_session_array"
    assert reloaded["imported_at_utc"] == "2026-12-09T09:55:16Z"


def test_auth_import_positional_file_stdin_clipboard_and_conflicts(tmp_path: Path) -> None:
    runner = CliRunner()
    sample_file = tmp_path / "export.txt"
    sample_file.write_text("Cookie: sessionid=A1; csrftoken=B1\n", encoding="utf-8")

    # Positional '-'
    r1 = runner.invoke(cli, ["auth", "import", "-", "--json"], input="Cookie: sessionid=A0; csrftoken=B0\n")
    assert r1.exit_code == 0, r1.output
    assert json.loads(r1.output)["data"]["importSource"] == "stdin"

    # Positional file
    r2 = runner.invoke(cli, ["auth", "import", str(sample_file), "--json"])
    assert r2.exit_code == 0, r2.output
    assert json.loads(r2.output)["data"]["importSource"] == "file:export.txt"

    # --from-clipboard mocked
    with mock.patch("threads_cli.commands.auth_cmd.read_clipboard_silently", return_value=("Cookie: sessionid=A2; csrftoken=B2", "mock-clip")):
        r3 = runner.invoke(cli, ["auth", "import", "--from-clipboard", "--json"])
    assert r3.exit_code == 0, r3.output
    assert json.loads(r3.output)["data"]["importSource"] == "clipboard:mock-clip"

    # Conflict between positional and --file
    r_bad = runner.invoke(cli, ["auth", "import", "-", "--file", str(sample_file), "--json"])
    assert r_bad.exit_code == 2
    assert json.loads(r_bad.output)["error"]["code"] == "invalid_input"


def test_parse_rejects_empty_or_non_threads_domain() -> None:
    with pytest.raises(AuthenticationError):
        parse_session_payload("   ")
    with pytest.raises(AuthenticationError):
        parse_session_payload(json.dumps([{"name": "sessionid", "value": "X", "domain": ".other.example"}]))
