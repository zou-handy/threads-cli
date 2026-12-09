"""Diagnostic (`doctor`) and shell completion (`completion`) commands."""

from __future__ import annotations

import os
import platform
import stat
import sys
from typing import Any

import click
from rich.console import Console
from rich.table import Table

from .. import __version__
from ..auth import get_curl_cffi_version, load_session, summarize_session_sanitized
from ..config import get_config_dir, get_config_file_path, get_session_path, load_config
from ..constants import (
    get_chrome_version,
    pick_chrome_impersonate_target,
)
from ..exceptions import AuthenticationError, InvalidInputError
from ..output import emit_data, structured_output_options


def _parse_ver(raw: str | None) -> tuple[int, ...]:
    if not raw:
        return (0, 0, 0)
    parts: list[int] = []
    for seg in raw.split(".")[:3]:
        digits = "".join(ch for ch in seg if ch.isdigit())
        parts.append(int(digits) if digits else 0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def collect_doctor_checks(session_file: str | None = None) -> list[dict[str, Any]]:
    """Collect metadata-only diagnostics (NEVER inspects or prints secret values)."""
    checks: list[dict[str, Any]] = []

    checks.append(
        {
            "name": "cli_version",
            "status": "ok",
            "detail": f"threads-cli {__version__} (Python {platform.python_version()})",
        }
    )

    cffi_ver = get_curl_cffi_version()
    target = pick_chrome_impersonate_target()
    if cffi_ver and _parse_ver(cffi_ver) >= (0, 15, 0):
        checks.append(
            {
                "name": "curl_cffi",
                "status": "ok",
                "detail": f"curl_cffi {cffi_ver} (>=0.15.0 safe floor), target={target}, ua_chrome={get_chrome_version()}",
            }
        )
    elif cffi_ver:
        checks.append(
            {
                "name": "curl_cffi",
                "status": "warn",
                "detail": f"curl_cffi {cffi_ver} is below 0.15.0 (upgrade to fix CVE-2026-33752)",
            }
        )
    else:
        checks.append(
            {
                "name": "curl_cffi",
                "status": "warn",
                "detail": "curl_cffi not installed (public zero-login works; authenticated commands require curl_cffi>=0.15.0)",
            }
        )

    cfg_dir = get_config_dir()
    cfg_file = get_config_file_path()
    checks.append(
        {
            "name": "config_dir",
            "status": "ok",
            "detail": f"{cfg_dir} (config.yaml {'present' if cfg_file.is_file() else 'not set'})",
        }
    )

    sess_path = get_session_path(session_file)
    if not sess_path.is_file():
        checks.append(
            {
                "name": "session_file",
                "status": "info",
                "detail": f"Not configured at {sess_path} (optional; only needed for `saved` or `search --auth`)",
            }
        )
    else:
        mode = stat.S_IMODE(os.stat(sess_path).st_mode)
        perm_ok = (mode & 0o077) == 0
        checks.append(
            {
                "name": "session_permissions",
                "status": "ok" if perm_ok else "warn",
                "detail": f"{sess_path} mode={oct(mode)} ({'owner-only OK' if perm_ok else 'too permissive; chmod 600'})",
            }
        )
        try:
            sess_data = load_session(sess_path)
            summary = summarize_session_sanitized(sess_data, sess_path)
            expired_note = (
                f", expired={summary.expired_keys}" if summary.expired_keys else ""
            )
            checks.append(
                {
                    "name": "session_metadata",
                    "status": "warn" if summary.expired_keys else "ok",
                    "detail": f"valid ({summary.key_count} keys, format={summary.source_format}{expired_note})",
                }
            )
        except AuthenticationError as exc:
            checks.append(
                {
                    "name": "session_metadata",
                    "status": "error",
                    "detail": str(exc),
                }
            )

    return checks


@click.command("doctor")
@click.option("--session-file", type=str, default=None, help="Override session.json path.")
@structured_output_options(include_md=False, include_compact=False)
def doctor_command(
    session_file: str | None,
    as_json: bool,
    as_yaml: bool,
    out_path: str | None,
) -> None:
    """Run metadata-only environment and session diagnostics (never prints secrets)."""
    cfg = load_config()
    checks = collect_doctor_checks(session_file=session_file)
    data = {"checks": checks}
    if emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
    ):
        return

    console = Console()
    table = Table(title="threads-cli doctor", show_lines=False)
    table.add_column("Check", style="bold")
    table.add_column("Status")
    table.add_column("Detail")
    for item in checks:
        st = item["status"]
        color = {"ok": "green", "info": "cyan", "warn": "yellow", "error": "red"}.get(st, "white")
        table.add_row(item["name"], f"[{color}]{st.upper()}[/{color}]", item["detail"])
    console.print(table)


@click.command("completion")
@click.argument("shell", type=click.Choice(["bash", "zsh", "fish"], case_sensitive=False))
def completion_command(shell: str) -> None:
    """Print shell completion script for bash, zsh, or fish."""
    sh = shell.lower()
    env_var = "_THREADS_COMPLETE"
    mode_map = {"bash": "bash_source", "zsh": "zsh_source", "fish": "fish_source"}
    if sh not in mode_map:
        raise InvalidInputError(f"Unsupported shell: {shell}")

    from click.shell_completion import get_completion_class

    from ..cli import cli as root_cli

    comp_cls = get_completion_class(sh)
    if comp_cls is None:
        raise InvalidInputError(f"Click completion backend unavailable for {sh}.")
    comp = comp_cls(root_cli, {}, "threads", env_var)
    try:
        script = comp.source()
    except Exception as exc:
        raise InvalidInputError(f"Failed to generate completion ({exc.__class__.__name__}).") from None
    click.echo(script)
    if sys.stdout.isatty():
        click.echo(
            f'# Tip: eval "$({env_var}={mode_map[sh]} threads)"',
            err=True,
        )
