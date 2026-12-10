"""Local archive commands: `sync`, `find`, and `archive stats`."""

from __future__ import annotations

from typing import Any

import click
from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from ..archive import ArchiveStore
from ..client import ThreadsClient
from ..config import get_archive_db_path, load_config
from ..constants import AUTH_DEFAULT_PAGES, AUTH_MAX_PAGES_CAP, AUTH_MIN_DELAY
from ..exceptions import InvalidInputError
from ..export_importer import import_meta_export
from ..output import (
    emit_data,
    emit_groups_output,
    resolve_output_format,
    structured_output_options,
    write_or_echo,
)
from ..semantic import (
    DEFAULT_BATCH_SIZE,
    DEFAULT_EMBED_PROVIDER,
    DEFAULT_RERANK_CANDIDATES,
    SUPPORTED_EMBED_PROVIDERS,
    EmbeddingClient,
    RerankClient,
    semantic_search_posts,
)
from ..serialization import groups_to_markdown

_SUPPORTED_SYNC_SCOPES = ("saved", "liked")


def _parse_scopes(raw: str) -> list[str]:
    scopes = [s.strip().lower() for s in raw.split(",") if s.strip()]
    if not scopes:
        raise InvalidInputError("At least one sync scope is required (e.g. saved or saved,liked).")
    invalid = [s for s in scopes if s not in _SUPPORTED_SYNC_SCOPES]
    if invalid:
        raise InvalidInputError(
            f"Unsupported sync scope(s): {', '.join(invalid)}. "
            f"Supported: {', '.join(_SUPPORTED_SYNC_SCOPES)}."
        )
    deduped: list[str] = []
    for sc in scopes:
        if sc not in deduped:
            deduped.append(sc)
    return deduped


@click.command("sync")
@click.option(
    "--scope",
    "scope_str",
    type=str,
    default="saved",
    show_default=True,
    help="Comma-separated scopes to sync (saved, liked, or saved,liked).",
)
@click.option(
    "--max-pages",
    "--pages",
    "max_pages",
    type=int,
    default=AUTH_DEFAULT_PAGES,
    show_default=True,
    help=f"Maximum pages per scope (cap {AUTH_MAX_PAGES_CAP}).",
)
@click.option(
    "--delay",
    type=float,
    default=AUTH_MIN_DELAY,
    show_default=True,
    help=f"Seconds between authenticated pagination requests (min {AUTH_MIN_DELAY}s).",
)
@click.option(
    "--full",
    is_flag=True,
    help="Disable watermark early-stop and scan up to --max-pages.",
)
@click.option("--db", "db_path", type=str, default=None, help="Override archive.db path.")
@click.option("--session-file", type=str, default=None, help="Override local session.json path.")
@click.option("--proxy", type=str, default="", help="Optional HTTP/SOCKS proxy URL.")
@click.option("--allow-stdlib-tls", is_flag=True, help="Allow stdlib TLS fallback if curl_cffi is missing.")
@structured_output_options(include_md=False, include_compact=False)
def sync_command(
    scope_str: str,
    max_pages: int,
    delay: float,
    full: bool,
    db_path: str | None,
    session_file: str | None,
    proxy: str,
    allow_stdlib_tls: bool,
    as_json: bool,
    as_yaml: bool,
    out_path: str | None,
) -> None:
    """Incrementally sync personal Threads collections into local SQLite + FTS5 archive."""
    scopes = _parse_scopes(scope_str)
    cfg = load_config()
    client = ThreadsClient(
        session_path=session_file,
        proxy=proxy,
        timeout=int(cfg["rateLimit"]["timeout"]),
        allow_stdlib_tls=allow_stdlib_tls,
    )
    target_db = get_archive_db_path(db_path)

    per_scope: dict[str, dict[str, Any]] = {}
    all_warnings: list[str] = []

    with ArchiveStore(target_db) as store:
        for sc in scopes:
            stop_codes = None if full else store.existing_codes_in_scope(sc)
            if sc == "saved":
                res = client.fetch_saved(
                    limit=0,
                    pages=max_pages,
                    delay=delay,
                    stop_codes=stop_codes,
                )
            elif sc == "liked":
                res = client.fetch_liked(
                    limit=0,
                    pages=max_pages,
                    delay=delay,
                    stop_codes=stop_codes,
                )
            else:  # pragma: no cover
                raise InvalidInputError(f"Unsupported scope: {sc}")

            added, updated = store.upsert_groups(res.groups, scope=sc, source="live")
            latest_code = res.groups[0].items[0].code if (res.groups and res.groups[0].items) else None
            latest_ts = res.groups[0].items[0].timestamp if (res.groups and res.groups[0].items) else None
            store.record_sync_watermark(
                sc,
                latest_code=latest_code,
                latest_timestamp=latest_ts,
                added=added,
                early_stopped=res.early_stopped,
            )
            all_warnings.extend(res.warnings)
            per_scope[sc] = {
                "fetched": len(res.groups),
                "added": added,
                "updated": updated,
                "earlyStopped": res.early_stopped,
                "latestCode": latest_code,
            }
        stats = store.stats()

    data = {
        "dbPath": stats["dbPath"],
        "totalPosts": stats["totalPosts"],
        "synced": per_scope,
    }
    if emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
        warnings=all_warnings or None,
    ):
        return

    console = Console()
    for w in all_warnings:
        console.print(f"[yellow][threads-cli] {w}[/yellow]", highlight=False)
    table = Table(title="threads-cli sync", show_lines=False)
    table.add_column("Scope", style="bold")
    table.add_column("Fetched", justify="right")
    table.add_column("Added", justify="right", style="green")
    table.add_column("Updated", justify="right")
    table.add_column("Early Stop")
    for sc, info in per_scope.items():
        table.add_row(
            sc,
            str(info["fetched"]),
            str(info["added"]),
            str(info["updated"]),
            "yes (watermark hit)" if info["earlyStopped"] else "no",
        )
    console.print(table)
    console.print(f"[dim]Archive DB: {stats['dbPath']} ({stats['totalPosts']} unique posts)[/dim]")


@click.command("find")
@click.argument("query", required=False, default="")
@click.option(
    "--scope",
    type=str,
    default="all",
    show_default=True,
    help="Filter by scope (all, saved, liked, threads, imported).",
)
@click.option("--author", type=str, default=None, help="Filter by exact author handle (with or without @).")
@click.option("--limit", type=int, default=20, show_default=True, help="Maximum archived posts to return.")
@click.option(
    "--semantic",
    is_flag=True,
    help="Use cached embedding cosine similarity search (opt-in network for query & uncached posts).",
)
@click.option(
    "--rerank",
    is_flag=True,
    help="Enable stage-2 POST /rerank cross-encoder reranking (requires --semantic).",
)
@click.option(
    "--top-k",
    "top_k",
    type=int,
    default=None,
    help="Maximum semantic results to return (defaults to --limit when --semantic is enabled).",
)
@click.option(
    "--rerank-candidates",
    "rerank_candidates",
    type=int,
    default=DEFAULT_RERANK_CANDIDATES,
    show_default=True,
    help="Number of coarse cosine candidates sent to the reranker when --rerank is set.",
)
@click.option(
    "--provider",
    type=click.Choice(SUPPORTED_EMBED_PROVIDERS, case_sensitive=False),
    default=DEFAULT_EMBED_PROVIDER,
    show_default=True,
    help="Embedding provider for --semantic (gemini, openai, siliconflow, ollama).",
)
@click.option("--model", type=str, default=None, help="Override embedding model name for --semantic.")
@click.option(
    "--base-url",
    "base_url",
    type=str,
    default=None,
    help="Override embedding API base URL for --semantic.",
)
@click.option(
    "--rerank-url",
    "rerank_url",
    type=str,
    default=None,
    help="Override POST /rerank endpoint URL (SiliconFlow, Jina, Cohere, etc.).",
)
@click.option(
    "--rerank-model",
    "rerank_model",
    type=str,
    default=None,
    help="Override rerank model name (default BAAI/bge-reranker-v2-m3).",
)
@click.option(
    "--rerank-key",
    "rerank_key",
    type=str,
    default=None,
    help="Optional rerank API key (prefer RERANK_API_KEY env var to avoid shell history exposure).",
)
@click.option(
    "--batch-size",
    "batch_size",
    type=int,
    default=DEFAULT_BATCH_SIZE,
    show_default=True,
    help="Texts per embedding API batch request when filling SQLite vector cache.",
)
@click.option("--dimensions", type=int, default=None, help="Optional embedding dimensionality override.")
@click.option("--proxy", type=str, default="", help="Optional HTTP/SOCKS proxy URL for --semantic.")
@click.option("--db", "db_path", type=str, default=None, help="Override archive.db path.")
@structured_output_options(include_md=True, include_compact=True)
def find_command(
    query: str,
    scope: str,
    author: str | None,
    limit: int,
    semantic: bool,
    rerank: bool,
    top_k: int | None,
    rerank_candidates: int,
    provider: str,
    model: str | None,
    base_url: str | None,
    rerank_url: str | None,
    rerank_model: str | None,
    rerank_key: str | None,
    batch_size: int,
    dimensions: int | None,
    proxy: str,
    db_path: str | None,
    as_json: bool,
    as_yaml: bool,
    as_md: bool,
    compact: bool,
    out_path: str | None,
) -> None:
    """Search local archived posts offline via FTS5, or semantically via `--semantic [--rerank]`."""
    if rerank and not semantic:
        raise InvalidInputError("--rerank requires --semantic.")
    if semantic and not query.strip():
        raise InvalidInputError("Semantic search requires a non-empty query.")

    eff_top_k = top_k if top_k is not None else limit
    if semantic and eff_top_k <= 0:
        raise InvalidInputError("--top-k must be a positive integer.")
    if semantic and rerank_candidates <= 0:
        raise InvalidInputError("--rerank-candidates must be a positive integer.")

    cfg = load_config()
    target_db = get_archive_db_path(db_path)
    cfg_default = str(cfg["display"].get("output", "auto"))
    eff_compact = compact or bool(cfg["display"].get("compact"))

    if not target_db.is_file():
        emit_groups_output(
            [],
            as_json=as_json,
            as_yaml=as_yaml,
            as_md=as_md,
            compact=eff_compact,
            config_default=cfg_default,
            out_path=out_path,
            title=f"Local Archive Search: {query or '*'}",
            empty_msg=f"No local archive found at {target_db}. Run `threads sync` or `threads import-export` first.",
        )
        return

    eff_scope = scope.strip().lower()
    sem_meta_note = ""
    if semantic:
        embedder = EmbeddingClient(
            provider=provider,
            model=model,
            base_url=base_url,
            dimensions=dimensions,
            timeout=max(30, int(cfg["rateLimit"]["timeout"])),
            proxy=proxy,
        )
        reranker = (
            RerankClient(
                url=rerank_url,
                model=rerank_model,
                api_key=rerank_key,
                timeout=max(30, int(cfg["rateLimit"]["timeout"])),
                proxy=proxy,
            )
            if rerank
            else None
        )
        with ArchiveStore(target_db) as store:
            sem_report = semantic_search_posts(
                store,
                embedder,
                query,
                scope=eff_scope,
                author=author,
                top_k=eff_top_k,
                reranker=reranker,
                rerank_candidates=rerank_candidates,
                batch_size=batch_size,
            )
            records = sem_report.results
            groups = store.records_to_groups(records)
        rr_part = f" + rerank({sem_report.rerank_model})" if sem_report.reranked else ""
        sem_meta_note = (
            f"Semantic ({sem_report.provider}/{sem_report.model}{rr_part}, "
            f"reused={sem_report.embeddings_reused}, computed={sem_report.embeddings_computed})"
        )
    else:
        with ArchiveStore(target_db) as store:
            groups, records = store.search_as_groups(
                query,
                scope=eff_scope,
                author=author,
                limit=limit,
            )

    fmt = resolve_output_format(
        as_json=as_json,
        as_yaml=as_yaml,
        as_md=as_md,
        compact=eff_compact,
        config_default=cfg_default,
    )
    if fmt in ("json", "yaml"):
        if eff_compact:
            data: list[dict[str, Any]] = []
            for r in records:
                item: dict[str, Any] = {
                    "author": r["username"],
                    "code": r["code"],
                    "time": r["timestamp"],
                    "text": r["text"],
                    "likes": r["likes"],
                    "url": r["url"],
                    "scopes": r["scopes"],
                }
                if "semanticScore" in r:
                    item["semanticScore"] = r["semanticScore"]
                if "rerankScore" in r:
                    item["rerankScore"] = r["rerankScore"]
                data.append(item)
        else:
            data = records
        emit_data(
            data,
            as_json=(fmt == "json"),
            as_yaml=(fmt == "yaml"),
            out_path=out_path,
        )
        return

    if fmt == "md":
        heading = (
            f"Threads Semantic Search: {query}"
            if semantic
            else f"Threads Local Archive: {query or 'All'}"
        )
        rendered = groups_to_markdown(groups, heading=heading)
        write_or_echo(
            rendered,
            out_path,
            summary_note=(
                f"[threads-cli] Wrote {len(groups)} archived items (Markdown) to {out_path}"
                if out_path
                else ""
            ),
        )
        return

    if semantic:
        console = Console()
        if not records:
            console.print(f"[dim]No semantic matches found for '{query}'.[/dim]")
            return
        table = Table(title=f"Semantic Search: {query} (scope={scope})", show_lines=True)
        table.add_column("#", style="cyan", width=4)
        table.add_column("Score", justify="right", style="green")
        table.add_column("Author", style="bold")
        table.add_column("Time", style="dim")
        table.add_column("Text")
        for idx, rec in enumerate(records, 1):
            cos_s = rec.get("semanticScore")
            rr_s = rec.get("rerankScore")
            if rr_s is not None:
                score_txt = f"rr={rr_s:.3f}\ncos={cos_s:.3f}" if cos_s is not None else f"rr={rr_s:.3f}"
            else:
                score_txt = f"cos={cos_s:.3f}" if cos_s is not None else "-"
            table.add_row(str(idx), score_txt, f"@{rec['username']}", str(rec["timestamp"]), str(rec["text"]))
        if out_path:
            rendered_md = groups_to_markdown(groups, heading=f"Threads Semantic Search: {query}")
            write_or_echo(
                rendered_md,
                out_path,
                summary_note=f"[threads-cli] Wrote {len(groups)} items to {out_path}",
            )
        else:
            console.print(table)
            console.print(f"[dim]{sem_meta_note}[/dim]")
        return

    emit_groups_output(
        groups,
        as_json=False,
        as_yaml=False,
        as_md=False,
        compact=False,
        config_default="rich",
        out_path=out_path,
        title=f"Local Archive Search: {query or '*'} (scope={scope})",
        empty_msg=f"No local archived posts matched '{query}'.",
    )


@click.group("archive")
def archive_group() -> None:
    """Inspect and manage local SQLite FTS5 archive."""


@archive_group.command("stats")
@click.option("--db", "db_path", type=str, default=None, help="Override archive.db path.")
@structured_output_options(include_md=False, include_compact=False)
def archive_stats(
    db_path: str | None,
    as_json: bool,
    as_yaml: bool,
    out_path: str | None,
) -> None:
    """Show local archive database counts, scope watermarks, and file permissions."""
    cfg = load_config()
    target_db = get_archive_db_path(db_path)
    if not target_db.is_file():
        data: dict[str, Any] = {
            "dbPath": str(target_db),
            "exists": False,
            "sizeBytes": 0,
            "fileMode": None,
            "permissionOk": None,
            "totalPosts": 0,
            "scopes": {},
            "watermarks": {},
            "embeddings": {},
        }
    else:
        with ArchiveStore(target_db) as store:
            data = {"exists": True, **store.stats()}

    if emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
    ):
        return

    console = Console()
    lines = [
        f"DB path: {data['dbPath']}",
        f"Exists: {'yes' if data['exists'] else 'no'}",
        f"Total unique posts: {data['totalPosts']}",
    ]
    if data["exists"]:
        lines.append(
            f"Permissions: {data['fileMode']} ({'owner-only OK' if data['permissionOk'] else 'WARNING: chmod 600'})"
        )
        lines.append(f"Size: {data['sizeBytes']} bytes")
    if data["scopes"]:
        lines.append("Scopes:")
        for sc, cnt in data["scopes"].items():
            wm = data["watermarks"].get(sc)
            wm_note = f" (last sync {wm['lastSyncAt']}, latest={wm['latestCode']})" if wm else ""
            lines.append(f"  - {sc}: {cnt}{wm_note}")
    if data.get("embeddings"):
        lines.append("Cached embeddings:")
        for emb_model, emb_cnt in data["embeddings"].items():
            lines.append(f"  - {emb_model}: {emb_cnt}")
    console.print(Panel("\n".join(lines), title="Threads Local Archive Stats", border_style="cyan"))


@click.command("import-export")
@click.argument("source_path")
@click.option(
    "--scope",
    "scope_str",
    type=str,
    default="saved,liked,threads",
    show_default=True,
    help="Comma-separated export scopes to import (saved, liked, threads).",
)
@click.option("--db", "db_path", type=str, default=None, help="Override archive.db path.")
@structured_output_options(include_md=False, include_compact=False)
def import_export_command(
    source_path: str,
    scope_str: str,
    db_path: str | None,
    as_json: bool,
    as_yaml: bool,
    out_path: str | None,
) -> None:
    """Import a Meta official Threads Data Export (.zip, directory, or .json) offline into SQLite FTS5."""
    allowed = {"saved", "liked", "threads"}
    requested = {s.strip().lower() for s in scope_str.split(",") if s.strip()}
    invalid = sorted(requested - allowed)
    if not requested or invalid:
        raise InvalidInputError(
            f"Invalid import scope(s): {', '.join(invalid) or '(empty)'}. Supported: saved, liked, threads."
        )

    cfg = load_config()
    target_db = get_archive_db_path(db_path)
    with ArchiveStore(target_db) as store:
        report = import_meta_export(source_path, store, scopes=requested)

    data = report.to_dict()
    if emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=str(cfg["display"].get("output", "auto")),
        out_path=out_path,
    ):
        return

    console = Console()
    table = Table(title="threads-cli import-export (offline)", show_lines=False)
    table.add_column("Scope", style="bold")
    table.add_column("Parsed", justify="right")
    table.add_column("Added", justify="right", style="green")
    table.add_column("Merged/Updated", justify="right")
    for sc, info in report.per_scope.items():
        table.add_row(sc, str(info["parsed"]), str(info["added"]), str(info["updated"]))
    console.print(table)
    console.print(
        f"[dim]Processed {len(report.files_processed)} file(s), skipped {report.files_skipped}. "
        f"Archive DB: {report.db_path} ({report.total_posts_in_db} unique posts)[/dim]"
    )
