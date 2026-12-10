"""Embedding vector classification command: `threads-cli tag`."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import click
from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from ..archive import ArchiveStore
from ..config import get_archive_db_path, load_config
from ..exceptions import InvalidInputError
from ..output import emit_data
from ..semantic import (
    DEFAULT_BATCH_SIZE,
    DEFAULT_CATEGORIES,
    DEFAULT_EMBED_PROVIDER,
    DEFAULT_TAG_MARGIN,
    DEFAULT_TAG_THRESHOLD,
    SUPPORTED_EMBED_PROVIDERS,
    EmbeddingClient,
    build_ai_tag_pack,
    classify_posts_by_embedding,
    load_categories_file,
    plan_post_embeddings,
    resolve_cache_model_key,
    resolve_embedding_defaults,
)

_SUPPORTED_TAG_SCOPES = ("all", "saved", "liked", "threads", "imported")


@click.command("tag")
@click.option(
    "--scope",
    type=click.Choice(_SUPPORTED_TAG_SCOPES, case_sensitive=False),
    default="all",
    show_default=True,
    help="Archive scope to classify (saved, liked, all, threads, imported).",
)
@click.option(
    "--provider",
    type=click.Choice(SUPPORTED_EMBED_PROVIDERS, case_sensitive=False),
    default=DEFAULT_EMBED_PROVIDER,
    show_default=True,
    help="Embedding provider (gemini, openai, siliconflow, ollama).",
)
@click.option(
    "--model",
    type=str,
    default=None,
    help="Override embedding model name (defaults by provider).",
)
@click.option(
    "--base-url",
    "base_url",
    type=str,
    default=None,
    help="Override API base URL (e.g. https://api.siliconflow.cn/v1 or http://127.0.0.1:11434/v1).",
)
@click.option(
    "--threshold",
    type=float,
    default=DEFAULT_TAG_THRESHOLD,
    show_default=True,
    help="Minimum cosine similarity to assign a category.",
)
@click.option(
    "--margin",
    type=float,
    default=DEFAULT_TAG_MARGIN,
    show_default=True,
    help="Minimum top1 - top2 cosine margin required to assign a category.",
)
@click.option(
    "--categories-file",
    "categories_file",
    type=str,
    default=None,
    help="Optional JSON/YAML file defining custom category prototypes.",
)
@click.option(
    "-o",
    "--out",
    "out_path",
    type=str,
    default=None,
    help="Write web-compatible {\"threads_memory_tags\": {...}} JSON pack to file (e.g. threads_memory_tags.json).",
)
@click.option(
    "--dry-run",
    "dry_run",
    is_flag=True,
    help="Inspect local archive & vector cache plan without calling APIs or writing --out.",
)
@click.option("--db", "db_path", type=str, default=None, help="Override archive.db path.")
@click.option(
    "--batch-size",
    "batch_size",
    type=int,
    default=DEFAULT_BATCH_SIZE,
    show_default=True,
    help="Texts per embedding API batch request.",
)
@click.option(
    "--dimensions",
    type=int,
    default=None,
    help="Optional embedding output dimensionality override.",
)
@click.option("--proxy", type=str, default="", help="Optional HTTP/SOCKS proxy URL.")
@click.option("--json", "as_json", is_flag=True, help="Output structured JSON summary envelope.")
@click.option("--yaml", "as_yaml", is_flag=True, help="Output structured YAML summary envelope.")
def tag_command(
    scope: str,
    provider: str,
    model: str | None,
    base_url: str | None,
    threshold: float,
    margin: float,
    categories_file: str | None,
    out_path: str | None,
    dry_run: bool,
    db_path: str | None,
    batch_size: int,
    dimensions: int | None,
    proxy: str,
    as_json: bool,
    as_yaml: bool,
) -> None:
    """Classify local archived posts via cached embeddings and emit web-compatible threads_memory_tags JSON."""
    if not (-1.0 <= threshold <= 1.0) or not math.isfinite(threshold):
        raise InvalidInputError("--threshold must be between -1.0 and 1.0.")
    if margin < 0.0 or not math.isfinite(margin):
        raise InvalidInputError("--margin must be >= 0.0.")
    if batch_size <= 0:
        raise InvalidInputError("--batch-size must be a positive integer.")
    if dimensions is not None and dimensions <= 0:
        raise InvalidInputError("--dimensions must be a positive integer.")

    eff_scope = scope.strip().lower()
    categories = (
        load_categories_file(categories_file)
        if categories_file
        else list(DEFAULT_CATEGORIES)
    )
    eff_provider, eff_model, eff_base_url = resolve_embedding_defaults(
        provider, model=model, base_url=base_url
    )
    cfg = load_config()
    cfg_default = str(cfg["display"].get("output", "auto"))
    target_db = get_archive_db_path(db_path)

    if not target_db.is_file():
        warn = (
            f"No local archive found at {target_db}. "
            "Run `threads sync` or `threads import-export` first."
        )
        empty_data: dict[str, Any] = {
            "dbPath": str(target_db),
            "scope": eff_scope,
            "provider": eff_provider,
            "model": eff_model,
            "threshold": threshold,
            "margin": margin,
            "dryRun": dry_run,
            "outPath": None,
            "totalPosts": 0,
            "postsWithText": 0,
            "postsSkippedEmpty": 0,
            "embeddingsReused": 0,
            "embeddingsComputed": 0,
            "taggedPosts": 0,
            "untaggedPosts": 0,
            "categoryCounts": {},
            "threads_memory_tags": {},
        }
        if emit_data(
            empty_data,
            as_json=as_json,
            as_yaml=as_yaml,
            config_default=cfg_default,
            warnings=[warn],
        ):
            return
        Console().print(f"[yellow][threads-cli] {warn}[/yellow]", highlight=False)
        return

    if dry_run:
        cache_model_key = resolve_cache_model_key(eff_provider, eff_model, dimensions)
        with ArchiveStore(target_db) as store:
            posts = store.list_posts_in_scope(scope=eff_scope)
            text_posts, cached_cnt, missing_cnt = plan_post_embeddings(
                store, posts, model_key=cache_model_key, expected_dim=dimensions
            )
        post_batches = (missing_cnt + batch_size - 1) // batch_size if missing_cnt else 0
        proto_batches = (len(categories) + batch_size - 1) // batch_size if text_posts else 0
        dry_data: dict[str, Any] = {
            "dbPath": str(target_db),
            "scope": eff_scope,
            "provider": eff_provider,
            "model": eff_model,
            "baseUrl": eff_base_url,
            "threshold": threshold,
            "margin": margin,
            "dryRun": True,
            "outPath": None,
            "plannedOutPath": str(Path(out_path).expanduser()) if out_path else None,
            "totalPosts": len(posts),
            "postsWithText": len(text_posts),
            "postsSkippedEmpty": len(posts) - len(text_posts),
            "embeddingsCached": cached_cnt,
            "embeddingsNeeded": missing_cnt,
            "estimatedBatches": post_batches + proto_batches,
            "categories": [c.name for c in categories],
            "threads_memory_tags": {},
        }
        if emit_data(
            dry_data,
            as_json=as_json,
            as_yaml=as_yaml,
            config_default=cfg_default,
        ):
            return
        lines = [
            f"Archive DB: {target_db} (scope={eff_scope})",
            f"Provider/Model: {eff_provider} / {eff_model}",
            f"Posts: {len(posts)} total, {len(text_posts)} with text ({len(posts) - len(text_posts)} empty skipped)",
            f"Vector cache: {cached_cnt} cached hits, {missing_cnt} to embed (~{post_batches + proto_batches} API batch(es))",
            f"Categories ({len(categories)}): {', '.join(c.name for c in categories)}",
            f"Threshold: {threshold} | Margin: {margin}",
        ]
        if out_path:
            lines.append(f"Planned output (skipped in --dry-run): {Path(out_path).expanduser()}")
        Console().print(Panel("\n".join(lines), title="threads-cli tag (dry-run)", border_style="cyan"))
        return

    embedder = EmbeddingClient(
        provider=eff_provider,
        model=eff_model,
        base_url=eff_base_url,
        dimensions=dimensions,
        timeout=max(30, int(cfg["rateLimit"]["timeout"])),
        proxy=proxy,
    )
    with ArchiveStore(target_db) as store:
        report = classify_posts_by_embedding(
            store,
            embedder,
            scope=eff_scope,
            threshold=threshold,
            margin=margin,
            categories=categories,
            batch_size=batch_size,
        )

    warnings: list[str] = []
    if not report.threads_memory_tags:
        warnings.append(
            "No archived posts met the threshold/margin criteria; threads_memory_tags is empty."
        )

    written_path: Path | None = None
    if out_path:
        dest = Path(out_path).expanduser()
        if dest.is_symlink():
            raise InvalidInputError(
                f"Refusing to write tag pack through symbolic link: {dest}"
            )
        dest.parent.mkdir(parents=True, exist_ok=True)
        pack_payload = build_ai_tag_pack(report.threads_memory_tags)
        dest.write_text(
            json.dumps(pack_payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        written_path = dest

    data: dict[str, Any] = {
        "dbPath": str(target_db),
        "scope": report.scope,
        "provider": report.provider,
        "model": report.model,
        "threshold": report.threshold,
        "margin": report.margin,
        "dryRun": False,
        "outPath": str(written_path) if written_path else None,
        "totalPosts": report.total_posts,
        "postsWithText": report.posts_with_text,
        "postsSkippedEmpty": report.posts_skipped_empty,
        "embeddingsReused": report.embeddings_reused,
        "embeddingsComputed": report.embeddings_computed,
        "taggedPosts": report.tagged_posts,
        "untaggedPosts": report.untagged_posts,
        "categoryCounts": report.category_counts,
        "threads_memory_tags": report.threads_memory_tags,
    }

    if emit_data(
        data,
        as_json=as_json,
        as_yaml=as_yaml,
        config_default=cfg_default,
        warnings=warnings or None,
    ):
        return

    console = Console()
    for w in warnings:
        console.print(f"[yellow][threads-cli] {w}[/yellow]", highlight=False)
    table = Table(title=f"threads-cli tag ({report.provider} / {report.model})", show_lines=False)
    table.add_column("Category", style="bold")
    table.add_column("Matched", justify="right", style="green")
    for cat_name, cnt in report.category_counts.items():
        table.add_row(cat_name, str(cnt))
    if report.category_counts:
        console.print(table)
    console.print(
        f"[dim]Tagged {report.tagged_posts}/{report.posts_with_text} text posts "
        f"(cache reused={report.embeddings_reused}, newly embedded={report.embeddings_computed}, "
        f"threshold={report.threshold}, margin={report.margin}).[/dim]"
    )
    if written_path:
        console.print(f"[green]Wrote web-compatible tag pack to {written_path}[/green]")
