"""Public zero-login read commands (`profile`, `replies`, `reposts`, `search`, `post`)."""

from __future__ import annotations

import click

from ..client import ThreadsClient
from ..config import load_config
from ..constants import AUTH_MIN_DELAY, PUBLIC_DEFAULT_DELAY
from ..output import emit_groups_output, emit_post_detail_output, structured_output_options


def _split_keywords(raw: str) -> list[str] | None:
    if not raw or not raw.strip():
        return None
    return [k.strip() for k in raw.split(",") if k.strip()]


@click.command("profile")
@click.argument("username")
@click.option("--limit", type=int, default=10, show_default=True, help="Maximum threads to return.")
@click.option("--all", "fetch_all", is_flag=True, help="Paginate through public main posts.")
@click.option("--max-pages", type=int, default=20, show_default=True, help="Maximum GraphQL pages.")
@click.option("--delay", type=float, default=PUBLIC_DEFAULT_DELAY, show_default=True, help="Seconds between pages.")
@structured_output_options(include_md=True, include_compact=True)
def profile_command(
    username: str,
    limit: int,
    fetch_all: bool,
    max_pages: int,
    delay: float,
    as_json: bool,
    as_yaml: bool,
    as_md: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Read public posts from a Threads profile (100% zero-login)."""
    cfg = load_config()
    client = ThreadsClient(timeout=int(cfg["rateLimit"]["timeout"]))
    eff_limit = 0 if fetch_all else limit
    result = client.fetch_profile_tab(
        username,
        tab="threads",
        limit=eff_limit,
        max_pages=max_pages,
        delay=delay,
        paginate=fetch_all or limit > 10,
    )
    emit_groups_output(
        result.groups,
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=compact or bool(cfg["display"].get("compact")),
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
        next_cursor=result.next_cursor,
        warnings=result.warnings,
        title=f"@{username.lstrip('@')} — Threads",
    )


@click.command("replies")
@click.argument("username")
@click.option("--limit", type=int, default=50, show_default=True, help="Maximum reply threads to return.")
@click.option("--max-pages", type=int, default=20, show_default=True, help="Maximum GraphQL pages.")
@click.option("--filter", "filter_kw", type=str, default="", help="Comma-separated keywords to filter replies.")
@click.option("--delay", type=float, default=PUBLIC_DEFAULT_DELAY, show_default=True, help="Seconds between pages.")
@structured_output_options(include_md=True, include_compact=True)
def replies_command(
    username: str,
    limit: int,
    max_pages: int,
    filter_kw: str,
    delay: float,
    as_json: bool,
    as_yaml: bool,
    as_md: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Paginate public replies of a Threads user (100% zero-login)."""
    cfg = load_config()
    client = ThreadsClient(timeout=int(cfg["rateLimit"]["timeout"]))
    result = client.fetch_profile_tab(
        username,
        tab="replies",
        limit=limit,
        max_pages=max_pages,
        filter_keywords=_split_keywords(filter_kw),
        delay=delay,
        paginate=True,
    )
    emit_groups_output(
        result.groups,
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=compact or bool(cfg["display"].get("compact")),
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
        next_cursor=result.next_cursor,
        warnings=result.warnings,
        title=f"@{username.lstrip('@')} — Replies",
    )


@click.command("reposts")
@click.argument("username")
@click.option("--limit", type=int, default=30, show_default=True, help="Maximum reposts to return.")
@click.option("--max-pages", type=int, default=10, show_default=True, help="Maximum GraphQL pages.")
@click.option("--filter", "filter_kw", type=str, default="", help="Comma-separated keywords to filter reposts.")
@click.option("--delay", type=float, default=PUBLIC_DEFAULT_DELAY, show_default=True, help="Seconds between pages.")
@structured_output_options(include_md=True, include_compact=True)
def reposts_command(
    username: str,
    limit: int,
    max_pages: int,
    filter_kw: str,
    delay: float,
    as_json: bool,
    as_yaml: bool,
    as_md: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Paginate public reposts of a Threads user (100% zero-login)."""
    cfg = load_config()
    client = ThreadsClient(timeout=int(cfg["rateLimit"]["timeout"]))
    result = client.fetch_profile_tab(
        username,
        tab="reposts",
        limit=limit,
        max_pages=max_pages,
        filter_keywords=_split_keywords(filter_kw),
        delay=delay,
        paginate=True,
    )
    emit_groups_output(
        result.groups,
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=compact or bool(cfg["display"].get("compact")),
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
        next_cursor=result.next_cursor,
        warnings=result.warnings,
        title=f"@{username.lstrip('@')} — Reposts",
    )


@click.command("search")
@click.argument("query")
@click.option("--limit", type=int, default=15, show_default=True, help="Maximum search matches.")
@click.option("--recent", is_flag=True, help="Sort by most recent (&filter=recent).")
@click.option("--filter", "filter_kw", type=str, default="", help="Comma-separated local filter keywords.")
@click.option("--no-fallback", is_flag=True, help="Disable logged-out Traditional/primary-term fallback.")
@click.option("--auth", is_flag=True, help="Opt-in: reuse saved local session (off by default).")
@click.option("--session-file", type=str, default=None, help="Override session.json path (used only with --auth).")
@click.option("--delay", type=float, default=AUTH_MIN_DELAY, show_default=True, help="Pacing seconds for --auth.")
@click.option("--proxy", type=str, default="", help="Optional proxy URL for --auth.")
@click.option("--allow-stdlib-tls", is_flag=True, help="Allow stdlib TLS fallback for --auth if curl_cffi is missing.")
@structured_output_options(include_md=True, include_compact=True)
def search_command(
    query: str,
    limit: int,
    recent: bool,
    filter_kw: str,
    no_fallback: bool,
    auth: bool,
    session_file: str | None,
    delay: float,
    proxy: str,
    allow_stdlib_tls: bool,
    as_json: bool,
    as_yaml: bool,
    as_md: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Search Threads posts (zero-login default; pass --auth for opt-in session reuse)."""
    cfg = load_config()
    client = ThreadsClient(
        session_path=session_file,
        proxy=proxy,
        timeout=int(cfg["rateLimit"]["timeout"]),
        allow_stdlib_tls=allow_stdlib_tls,
    )
    result = client.search(
        query,
        recent=recent,
        limit=limit,
        filter_keywords=_split_keywords(filter_kw),
        auto_fallback=not no_fallback,
        auth=auth,
        delay=delay,
    )
    empty_msg = (
        f"No authenticated matches found for '{query}'."
        if auth
        else f"No logged-out index results for '{query}'. Try a shorter term or pass --auth."
    )
    emit_groups_output(
        result.groups,
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=compact or bool(cfg["display"].get("compact")),
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
        warnings=result.warnings,
        title=f"Threads Search: {query}",
        empty_msg=empty_msg,
    )


@click.command("post")
@click.argument("target")
@click.option("--limit", type=int, default=20, show_default=True, help="Maximum featured comments to include.")
@structured_output_options(include_md=False, include_compact=True)
def post_command(
    target: str,
    limit: int,
    as_json: bool,
    as_yaml: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Read a single public post, parent context, and featured replies (100% zero-login)."""
    cfg = load_config()
    client = ThreadsClient(timeout=int(cfg["rateLimit"]["timeout"]))
    detail = client.fetch_post(target, comment_limit=limit)
    emit_post_detail_output(
        detail,
        as_json=as_json,
        as_yaml=as_yaml,
        compact=compact or bool(cfg["display"].get("compact")),
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
    )
