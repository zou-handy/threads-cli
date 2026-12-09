"""Shared structured output envelope, Rich rendering, and file export for threads-cli."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from typing import Any, Callable

import click
import yaml
from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from .models import PostDetail, SessionSummary, ThreadGroup
from .serialization import (
    groups_to_compact_data,
    groups_to_data,
    groups_to_markdown,
    post_detail_to_dict,
)

SCHEMA_VERSION = "1"
_OUTPUT_ENV = "OUTPUT"


def ensure_utf8_streams() -> None:
    """Reconfigure stdout/stderr to UTF-8 on Windows to prevent GBK encoding failures."""
    if sys.platform != "win32":
        return
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def resolve_output_format(
    *,
    as_json: bool = False,
    as_yaml: bool = False,
    as_md: bool = False,
    compact: bool = False,
    config_default: str = "auto",
) -> str:
    """Resolve active output mode: ``json`` | ``yaml`` | ``md`` | ``rich``."""
    selected = sum(bool(x) for x in (as_json, as_yaml, as_md))
    if selected > 1:
        raise click.UsageError("Use only one of --json, --yaml, or --md.")
    if as_json:
        return "json"
    if as_yaml:
        return "yaml"
    if as_md:
        return "md"

    env_mode = os.getenv(_OUTPUT_ENV, config_default or "auto").strip().lower()
    if env_mode in ("json", "yaml", "md"):
        return env_mode
    if env_mode == "rich" and not compact:
        return "rich"

    if compact or not sys.stdout.isatty():
        return "yaml"
    return "rich"


def success_payload(
    data: Any,
    *,
    next_cursor: str | None = None,
    warnings: list[str] | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "ok": True,
        "schema_version": SCHEMA_VERSION,
        "data": data,
    }
    if next_cursor:
        payload["pagination"] = {"nextCursor": next_cursor}
    if warnings:
        payload["warnings"] = warnings
    return payload


def error_payload(
    code: str,
    message: str,
    *,
    details: Any | None = None,
) -> dict[str, Any]:
    error: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        error["details"] = details
    return {
        "ok": False,
        "schema_version": SCHEMA_VERSION,
        "error": error,
    }


def serialize_envelope(payload: dict[str, Any], fmt: str) -> str:
    if fmt == "json":
        return json.dumps(payload, ensure_ascii=False, indent=2)
    return yaml.safe_dump(
        payload,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
    ).rstrip("\n")


def write_or_echo(text: str, out_path: str | None = None, *, summary_note: str = "") -> None:
    if out_path:
        dest = Path(out_path).expanduser()
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text + "\n", encoding="utf-8")
        if summary_note:
            click.echo(summary_note, err=True)
    else:
        click.echo(text)


def emit_data(
    data: Any,
    *,
    as_json: bool = False,
    as_yaml: bool = False,
    compact: bool = False,
    config_default: str = "auto",
    out_path: str | None = None,
    next_cursor: str | None = None,
    warnings: list[str] | None = None,
) -> bool:
    """Emit structured YAML/JSON envelope if active format is machine-readable."""
    fmt = resolve_output_format(
        as_json=as_json,
        as_yaml=as_yaml,
        compact=compact,
        config_default=config_default,
    )
    if fmt == "rich":
        return False
    payload = success_payload(data, next_cursor=next_cursor, warnings=warnings)
    rendered = serialize_envelope(payload, fmt)
    write_or_echo(
        rendered,
        out_path,
        summary_note=f"[threads-cli] Wrote {fmt.upper()} output to {out_path}" if out_path else "",
    )
    return True


def emit_error(
    code: str,
    message: str,
    *,
    as_json: bool | None = None,
    as_yaml: bool | None = None,
    details: Any | None = None,
) -> bool:
    """Emit structured error envelope on machine-readable output modes."""
    if as_json is None or as_yaml is None:
        ctx = click.get_current_context(silent=True)
        params = ctx.params if ctx is not None else {}
        as_json = bool(params.get("as_json", False)) if as_json is None else as_json
        as_yaml = bool(params.get("as_yaml", False)) if as_yaml is None else as_yaml

    try:
        fmt = resolve_output_format(as_json=bool(as_json), as_yaml=bool(as_yaml))
    except click.UsageError:
        fmt = "json" if as_json else "yaml"

    if fmt in ("rich", "md"):
        return False

    payload = error_payload(code, message, details=details)
    click.echo(serialize_envelope(payload, fmt))
    return True


def emit_groups_output(
    groups: list[ThreadGroup],
    *,
    as_json: bool = False,
    as_yaml: bool = False,
    as_md: bool = False,
    compact: bool = False,
    config_default: str = "auto",
    out_path: str | None = None,
    next_cursor: str | None = None,
    warnings: list[str] | None = None,
    title: str = "Threads",
    empty_msg: str = "No posts found.",
) -> None:
    fmt = resolve_output_format(
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=compact,
        config_default=config_default,
    )
    if fmt in ("json", "yaml"):
        data = groups_to_compact_data(groups) if compact else groups_to_data(groups)
        payload = success_payload(data, next_cursor=next_cursor, warnings=warnings)
        rendered = serialize_envelope(payload, fmt)
        write_or_echo(
            rendered,
            out_path,
            summary_note=(
                f"[threads-cli] Wrote {len(groups)} items ({fmt}) to {out_path}"
                if out_path
                else ""
            ),
        )
        return

    if fmt == "md":
        rendered = groups_to_markdown(groups, heading=title)
        write_or_echo(
            rendered,
            out_path,
            summary_note=(
                f"[threads-cli] Wrote {len(groups)} items (Markdown) to {out_path}"
                if out_path
                else ""
            ),
        )
        return

    # Rich TTY rendering
    console = Console()
    for w in warnings or []:
        console.print(f"[yellow][threads-cli] {w}[/yellow]", highlight=False)
    if not groups:
        console.print(f"[dim]{empty_msg}[/dim]")
        return

    table = Table(title=title, show_lines=True)
    table.add_column("#", style="cyan", width=4)
    table.add_column("Author", style="bold")
    table.add_column("Time", style="dim")
    table.add_column("Text")
    table.add_column("Stats", justify="right")

    for idx, grp in enumerate(groups, 1):
        if not grp.items:
            continue
        lead = grp.items[0]
        body = lead.text
        if len(grp.items) > 1:
            body += f"\n(+{len(grp.items) - 1} thread items)"
        if lead.media:
            body += f"\n[{len(lead.media)} media]"
        stats = f"♥ {lead.metrics.likes} / 💬 {lead.metrics.replies}"
        table.add_row(str(idx), f"@{lead.author.username}", lead.timestamp, body, stats)

    if out_path:
        rendered_md = groups_to_markdown(groups, heading=title)
        write_or_echo(
            rendered_md,
            out_path,
            summary_note=f"[threads-cli] Wrote {len(groups)} items to {out_path}",
        )
    else:
        console.print(table)


def emit_post_detail_output(
    detail: PostDetail,
    *,
    as_json: bool = False,
    as_yaml: bool = False,
    compact: bool = False,
    config_default: str = "auto",
    out_path: str | None = None,
) -> None:
    data = post_detail_to_dict(detail, compact=compact)
    if emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        compact=compact,
        config_default=config_default,
        out_path=out_path,
    ):
        return

    console = Console()
    for idx, parent in enumerate(detail.parent_posts, 1):
        console.print(
            Panel(
                f"{parent.text}\n[dim]{parent.url}[/dim]",
                title=f"Parent {idx}: @{parent.author.username} ({parent.timestamp})",
                border_style="dim",
            )
        )

    post = detail.post
    stats = (
        f"likes {post.metrics.likes} · replies {post.metrics.replies} "
        f"· reposts {post.metrics.reposts} · views {post.metrics.views}"
    )
    console.print(
        Panel(
            f"{post.text}\n\n[dim]{stats}\n{post.url}[/dim]",
            title=f"@{post.author.username} ({post.timestamp})",
            border_style="cyan",
        )
    )
    if detail.comments:
        table = Table(title=f"Comments ({len(detail.comments)})", show_lines=True)
        table.add_column("#", width=4)
        table.add_column("Author", style="bold")
        table.add_column("Text")
        table.add_column("Likes", justify="right")
        for idx, c in enumerate(detail.comments, 1):
            table.add_row(str(idx), f"@{c.username}", c.text, str(c.likes))
        console.print(table)


def print_rich_session_summary(summary: SessionSummary, *, heading: str = "Threads Session Status") -> None:
    """Render sanitized SessionSummary in human-readable form (ZERO plaintext secrets)."""
    console = Console()
    lines = [f"Session file: {summary.session_file}"]
    if not summary.exists:
        lines.append("Configured: no (run `threads auth import --file <path>` or `--from-clipboard`)")
    else:
        perm_txt = (
            f"{summary.file_mode} (owner-only OK)"
            if summary.permission_ok
            else f"{summary.file_mode} (WARNING: too permissive, run chmod 600)"
        )
        lines.append(f"Permissions: {perm_txt}")
        lines.append(
            f"Format: {summary.source_format or 'unknown'} | Imported: {summary.imported_at_utc or 'unknown'}"
        )
        lines.append(f"Domains: {', '.join(summary.domains) or '-'}")
    cffi_txt = (
        f"available ({summary.curl_cffi_version})"
        if summary.curl_cffi_available
        else "NOT installed"
    )
    lines.append(f"TLS engine (curl_cffi): {cffi_txt}")
    if summary.keys:
        lines.append(f"Keys ({summary.key_count}, values redacted):")
        for name, ks in summary.keys.items():
            exp = ks.expires_utc or "session"
            if ks.expired:
                exp += " [EXPIRED]"
            lines.append(f"  - {name}: len={ks.length}, expires={exp}")
    if summary.missing_recommended_keys and summary.exists:
        lines.append(f"Missing recommended: {', '.join(summary.missing_recommended_keys)}")
    if summary.expired_keys:
        lines.append(f"Expired keys: {', '.join(summary.expired_keys)}")
    console.print(Panel("\n".join(lines), title=heading, border_style="green" if summary.exists else "yellow"))


def structured_output_options(*, include_md: bool = False, include_compact: bool = True) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Decorator adding standard --json/--yaml/(optional --md)/-c/--out options."""

    def decorator(command: Callable[..., Any]) -> Callable[..., Any]:
        command = click.option("-o", "--out", "out_path", type=str, default=None, help="Write output to file path.")(command)
        if include_compact:
            command = click.option("-c", "--compact", is_flag=True, help="Emit compact token-saving projection.")(command)
        if include_md:
            command = click.option("--md", "as_md", is_flag=True, help="Output as Markdown list.")(command)
        command = click.option("--yaml", "as_yaml", is_flag=True, help="Output as YAML envelope.")(command)
        command = click.option("--json", "as_json", is_flag=True, help="Output as JSON envelope.")(command)
        return command

    return decorator
