"""Opt-in authenticated personal collection commands: `saved` and `liked` (strictly read-only)."""

from __future__ import annotations

import click

from ..client import ThreadsClient
from ..config import load_config
from ..constants import AUTH_DEFAULT_PAGES, AUTH_MAX_PAGES_CAP, AUTH_MIN_DELAY
from ..output import emit_groups_output, structured_output_options


@click.command("saved")
@click.option("--limit", type=int, default=15, show_default=True, help="Maximum saved threads to return (0 for all fetched pages).")
@click.option(
    "--pages",
    "--max-pages",
    "pages",
    type=int,
    default=AUTH_DEFAULT_PAGES,
    show_default=True,
    help=f"Maximum pages to fetch (cap {AUTH_MAX_PAGES_CAP}).",
)
@click.option(
    "--delay",
    type=float,
    default=AUTH_MIN_DELAY,
    show_default=True,
    help=f"Seconds between authenticated pagination requests (min {AUTH_MIN_DELAY}s).",
)
@click.option("--session-file", type=str, default=None, help="Override local session.json path.")
@click.option("--proxy", type=str, default="", help="Optional HTTP/SOCKS proxy URL.")
@click.option(
    "--allow-stdlib-tls",
    is_flag=True,
    help="Allow fallback to stdlib urllib if curl_cffi is missing (higher risk-control exposure).",
)
@structured_output_options(include_md=True, include_compact=True)
def saved_command(
    limit: int,
    pages: int,
    delay: float,
    session_file: str | None,
    proxy: str,
    allow_stdlib_tls: bool,
    as_json: bool,
    as_yaml: bool,
    as_md: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Read your personal Threads Saved collection via local session reuse (read-only)."""
    cfg = load_config()
    client = ThreadsClient(
        session_path=session_file,
        proxy=proxy,
        timeout=int(cfg["rateLimit"]["timeout"]),
        allow_stdlib_tls=allow_stdlib_tls,
    )
    page_result = client.fetch_saved(limit=limit, pages=pages, delay=delay)
    emit_groups_output(
        page_result.groups,
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=compact or bool(cfg["display"].get("compact")),
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
        next_cursor=page_result.next_cursor,
        warnings=page_result.warnings,
        title="Threads Saved Collection",
        empty_msg="No saved posts found.",
    )


@click.command("liked")
@click.option("--limit", type=int, default=15, show_default=True, help="Maximum liked threads to return (0 for all fetched pages).")
@click.option(
    "--pages",
    "--max-pages",
    "pages",
    type=int,
    default=AUTH_DEFAULT_PAGES,
    show_default=True,
    help=f"Maximum pages to fetch (cap {AUTH_MAX_PAGES_CAP}).",
)
@click.option(
    "--delay",
    type=float,
    default=AUTH_MIN_DELAY,
    show_default=True,
    help=f"Seconds between authenticated pagination requests (min {AUTH_MIN_DELAY}s).",
)
@click.option("--session-file", type=str, default=None, help="Override local session.json path.")
@click.option("--proxy", type=str, default="", help="Optional HTTP/SOCKS proxy URL.")
@click.option(
    "--allow-stdlib-tls",
    is_flag=True,
    help="Allow fallback to stdlib urllib if curl_cffi is missing (higher risk-control exposure).",
)
@structured_output_options(include_md=True, include_compact=True)
def liked_command(
    limit: int,
    pages: int,
    delay: float,
    session_file: str | None,
    proxy: str,
    allow_stdlib_tls: bool,
    as_json: bool,
    as_yaml: bool,
    as_md: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Read your personal Threads Liked collection via local session reuse (read-only)."""
    cfg = load_config()
    client = ThreadsClient(
        session_path=session_file,
        proxy=proxy,
        timeout=int(cfg["rateLimit"]["timeout"]),
        allow_stdlib_tls=allow_stdlib_tls,
    )
    page_result = client.fetch_liked(limit=limit, pages=pages, delay=delay)
    emit_groups_output(
        page_result.groups,
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=compact or bool(cfg["display"].get("compact")),
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
        next_cursor=page_result.next_cursor,
        warnings=page_result.warnings,
        title="Threads Liked Collection",
        empty_msg="No liked posts found.",
    )
