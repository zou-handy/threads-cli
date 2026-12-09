"""Local session management commands: `auth import`, `auth status`, `auth clear`."""

from __future__ import annotations

import sys
from pathlib import Path

import click

from ..auth import (
    clear_session_file,
    load_session,
    parse_session_payload,
    read_clipboard_silently,
    save_session_file,
    summarize_session_sanitized,
)
from ..config import get_session_path, load_config
from ..exceptions import AuthenticationError, InvalidInputError
from ..output import emit_data, print_rich_session_summary, structured_output_options
from ..serialization import session_summary_to_dict


@click.group("auth")
def auth_group() -> None:
    """Manage local read-only web session reuse (never prints plaintext secrets)."""


@auth_group.command("import")
@click.argument("source", required=False, default=None)
@click.option("--file", "file_path", type=str, default=None, help="Import exported session from file path (or '-' for stdin).")
@click.option("--from-stdin", is_flag=True, help="Read exported session from stdin.")
@click.option("--from-clipboard", is_flag=True, help="Silently read exported session from system clipboard.")
@click.option("--session-file", type=str, default=None, help="Override target session.json path.")
@structured_output_options(include_md=False, include_compact=False)
def auth_import(
    source: str | None,
    file_path: str | None,
    from_stdin: bool,
    from_clipboard: bool,
    session_file: str | None,
    as_json: bool,
    as_yaml: bool,
    out_path: str | None,
) -> None:
    """Silently parse and store an exported Threads web session with 0600 permissions."""
    if source and file_path:
        raise InvalidInputError("Specify either positional SOURCE or --file, not both.")
    effective_file = file_path or source

    source_count = sum(
        bool(x)
        for x in (
            effective_file and effective_file != "-",
            from_clipboard,
            effective_file == "-" or from_stdin,
        )
    )
    if source_count > 1:
        raise InvalidInputError(
            "Choose only one import source: FILE, --from-clipboard, or stdin ('-' / --from-stdin)."
        )

    if from_clipboard:
        raw_text, clip_tool = read_clipboard_silently()
        origin = f"clipboard:{clip_tool}"
    elif effective_file and effective_file != "-":
        src = Path(effective_file).expanduser()
        if not src.is_file():
            raise InvalidInputError(f"Import file does not exist: {src}")
        raw_text = src.read_text(encoding="utf-8", errors="replace")
        origin = f"file:{src.name}"
    else:
        if sys.stdin.isatty():
            raise InvalidInputError(
                "Provide an input via --file <path>, --from-clipboard, or piped stdin ('-' / --from-stdin)."
            )
        raw_text = sys.stdin.read()
        origin = "stdin"

    target = get_session_path(session_file)
    session_data = parse_session_payload(raw_text)
    save_session_file(session_data, target)
    summary = summarize_session_sanitized(session_data, target, import_source=origin)
    data = session_summary_to_dict(summary)
    cfg = load_config()
    if not emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
    ):
        print_rich_session_summary(summary, heading="Imported Threads Session (0600)")


@auth_group.command("status")
@click.option("--session-file", type=str, default=None, help="Override session.json path.")
@structured_output_options(include_md=False, include_compact=False)
def auth_status(
    session_file: str | None,
    as_json: bool,
    as_yaml: bool,
    out_path: str | None,
) -> None:
    """Inspect local session metadata, permissions, and key expiry (zero plaintext)."""
    target = get_session_path(session_file)
    if not target.is_file():
        summary = summarize_session_sanitized(None, target)
    else:
        try:
            session_data = load_session(target)
        except AuthenticationError:
            raise
        summary = summarize_session_sanitized(session_data, target)
    data = session_summary_to_dict(summary)
    cfg = load_config()
    if not emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
    ):
        print_rich_session_summary(summary)


@auth_group.command("clear")
@click.option("--session-file", type=str, default=None, help="Override session.json path.")
@structured_output_options(include_md=False, include_compact=False)
def auth_clear(
    session_file: str | None,
    as_json: bool,
    as_yaml: bool,
    out_path: str | None,
) -> None:
    """Remove the stored local session.json file."""
    target = get_session_path(session_file)
    removed = clear_session_file(target)
    data = {"sessionFile": str(target), "removed": removed}
    cfg = load_config()
    if not emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
    ):
        if removed:
            click.echo(f"Removed local session file: {target}")
        else:
            click.echo(f"No session file found at: {target}")
