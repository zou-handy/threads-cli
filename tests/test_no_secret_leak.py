"""Zero plaintext credential leakage tests across CLI, doctor, auth, and errors."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from click.testing import CliRunner

from threads_cli.auth import parse_session_payload
from threads_cli.cli import cli
from threads_cli.exceptions import AuthenticationError

_SECRET_SESS = "SUPER_SECRET_SESSION_TOKEN_9876543210_NEVER_LEAK"
_SECRET_CSRF = "SUPER_SECRET_CSRF_TOKEN_ABCDEF123456_NEVER_LEAK"
_SECRET_RUR = "SUPER_SECRET_RUR_TOKEN_XYZ987_NEVER_LEAK"


def test_parse_error_never_leaks_secret_value() -> None:
    with pytest.raises(AuthenticationError) as exc_info:
        parse_session_payload(f"Cookie: sessionid={_SECRET_SESS}")
    assert _SECRET_SESS not in str(exc_info.value)


def test_cli_auth_import_status_doctor_clear_never_leak_secrets(tmp_path: Path) -> None:
    runner = CliRunner()
    raw_payload = json.dumps(
        [
            {
                "name": "sessionid",
                "value": _SECRET_SESS,
                "domain": ".threads.com",
                "expirationDate": 1928310400,
                "httpOnly": True,
                "secure": True,
            },
            {
                "name": "csrftoken",
                "value": _SECRET_CSRF,
                "domain": ".threads.com",
                "expirationDate": 1928310400,
                "httpOnly": False,
                "secure": True,
            },
            {
                "name": "rur",
                "value": _SECRET_RUR,
                "domain": ".threads.com",
                "httpOnly": True,
                "secure": True,
            },
        ]
    )

    commands = [
        (["auth", "import", "-", "--json"], raw_payload),
        (["auth", "status", "--json"], None),
        (["auth", "status", "--yaml"], None),
        (["doctor", "--json"], None),
        (["auth", "clear", "--json"], None),
    ]
    for argv, stdin_text in commands:
        result = runner.invoke(cli, argv, input=stdin_text)
        assert result.exit_code == 0, f"{argv} failed: {result.output}"
        for secret in (_SECRET_SESS, _SECRET_CSRF, _SECRET_RUR):
            assert secret not in result.output, f"Secret leaked in {argv}!"
