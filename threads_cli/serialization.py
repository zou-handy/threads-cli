"""Full, compact (-c), and Markdown serializers for threads-cli models."""

from __future__ import annotations

import datetime
from typing import Any

from .models import Comment, Post, PostDetail, SessionSummary, ThreadGroup


def post_to_dict(post: Post) -> dict[str, Any]:
    return {
        "username": post.author.username,
        "fullName": post.author.full_name,
        "code": post.code,
        "pk": post.pk,
        "timestamp": post.timestamp,
        "text": post.text,
        "likes": post.metrics.likes,
        "replies": post.metrics.replies,
        "reposts": post.metrics.reposts,
        "quotes": post.metrics.quotes,
        "url": post.url,
        "media": [{"url": m.url, "type": m.kind} for m in post.media],
    }


def post_to_compact_dict(post: Post) -> dict[str, Any]:
    """Token-efficient compact projection for LLM agents (-c/--compact)."""
    item: dict[str, Any] = {
        "author": post.author.username,
        "code": post.code,
        "time": post.timestamp,
        "text": post.text,
        "likes": post.metrics.likes,
        "url": post.url,
    }
    if post.media:
        item["mediaCount"] = len(post.media)
    return item


def comment_to_dict(comment: Comment) -> dict[str, Any]:
    return {
        "username": comment.username,
        "timestamp": comment.timestamp,
        "text": comment.text,
        "likes": comment.likes,
        "url": comment.url,
        "media": [{"url": m.url, "type": m.kind} for m in comment.media],
    }


def groups_to_data(groups: list[ThreadGroup]) -> list[dict[str, Any]]:
    """Serialize thread groups into flat agent-friendly items with optional thread replies."""
    out: list[dict[str, Any]] = []
    for grp in groups:
        if not grp.items:
            continue
        lead = post_to_dict(grp.items[0])
        if len(grp.items) > 1:
            lead["threadItems"] = [post_to_dict(sub) for sub in grp.items[1:]]
        out.append(lead)
    return out


def groups_to_compact_data(groups: list[ThreadGroup]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for grp in groups:
        if not grp.items:
            continue
        lead = post_to_compact_dict(grp.items[0])
        if len(grp.items) > 1:
            lead["threadItems"] = [post_to_compact_dict(sub) for sub in grp.items[1:]]
        out.append(lead)
    return out


def post_detail_to_dict(detail: PostDetail, *, compact: bool = False) -> dict[str, Any]:
    if compact:
        data = post_to_compact_dict(detail.post)
        if detail.parent_posts:
            data["parentPosts"] = [post_to_compact_dict(p) for p in detail.parent_posts]
        if detail.comments:
            data["comments"] = [
                {
                    "author": c.username,
                    "time": c.timestamp,
                    "text": c.text,
                    "likes": c.likes,
                }
                for c in detail.comments
            ]
        return data

    data = post_to_dict(detail.post)
    data["views"] = detail.post.metrics.views
    if detail.parent_posts:
        data["parentPosts"] = [post_to_dict(p) for p in detail.parent_posts]
    data["comments"] = [comment_to_dict(c) for c in detail.comments]
    return data


def session_summary_to_dict(summary: SessionSummary) -> dict[str, Any]:
    """Serialize sanitized SessionSummary (guaranteed zero plaintext secrets)."""
    out: dict[str, Any] = {
        "sessionFile": summary.session_file,
        "exists": summary.exists,
        "fileMode": summary.file_mode,
        "permissionOk": summary.permission_ok,
        "sourceFormat": summary.source_format,
        "importedAtUtc": summary.imported_at_utc,
        "domains": summary.domains,
        "keyCount": summary.key_count,
        "keys": {
            name: {
                "present": ks.present,
                "length": ks.length,
                "domain": ks.domain,
                "expiresUtc": ks.expires_utc,
                "expired": ks.expired,
                "httpOnly": ks.http_only,
                "secure": ks.secure,
            }
            for name, ks in summary.keys.items()
        },
        "missingRecommendedKeys": summary.missing_recommended_keys,
        "expiredKeys": summary.expired_keys,
        "curlCffiAvailable": summary.curl_cffi_available,
        "curlCffiVersion": summary.curl_cffi_version,
    }
    if summary.import_source is not None:
        out["importSource"] = summary.import_source
    return out


def groups_to_markdown(groups: list[ThreadGroup], *, heading: str = "Threads Export") -> str:
    """Render thread groups into clean mobile-friendly Markdown lists (zero wide tables)."""
    ts = datetime.datetime.now(tz=datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    lines = [f"# {heading}", "", f"- Exported: {ts}", f"- Items: {len(groups)}", ""]
    if not groups:
        lines.append("No items found.")
        return "\n".join(lines)

    for idx, grp in enumerate(groups, 1):
        if not grp.items:
            continue
        lead = grp.items[0]
        lines.append(f"## {idx}. @{lead.author.username} ({lead.timestamp or 'unknown time'})")
        lines.append(f"- URL: {lead.url} (`{lead.code}`)")
        lines.append(
            f"- Stats: likes {lead.metrics.likes} · replies {lead.metrics.replies} "
            f"· reposts {lead.metrics.reposts} · quotes {lead.metrics.quotes}"
        )
        if lead.text:
            lines.append("- Text:")
            for tl in lead.text.splitlines():
                lines.append(f"  > {tl}")
        if lead.media:
            lines.append(f"- Media ({len(lead.media)}):")
            for m_idx, media in enumerate(lead.media, 1):
                lines.append(f"  - [{m_idx} ({media.kind})]({media.url})")
        for sub in grp.items[1:]:
            lines.append(
                f"- Thread item @{sub.author.username} ({sub.timestamp}, likes {sub.metrics.likes}, {sub.url}):"
            )
            for sl in sub.text.splitlines():
                lines.append(f"  > {sl}")
        lines.append("")
    return "\n".join(lines).rstrip("\n")
