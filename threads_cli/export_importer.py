"""Offline Meta Threads Data Export importer (ZIP, directory, or single JSON).

Zero network requests. Handles Meta's UTF-8 Latin-1 double-encoded strings (mojibake)
idempotently and imports:
  - ``saved_threads.json`` (and legacy ``saved_posts.json``) -> scope ``saved``
  - ``liked_threads.json`` -> scope ``liked`` (metadata only; never stores "👍" as text)
  - ``threads_and_replies.json`` -> scope ``threads`` (deterministic idempotent keys)

Private inbox messages (``messages/inbox/*``), ad preferences, login history, and
settings files are explicitly skipped.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .archive import ArchiveStore
from .exceptions import InvalidInputError
from .models import Author, Media, Metrics, Post, ThreadGroup

_LATIN1_CHUNK_RE = re.compile(r"[\x80-\xff]+")
_POST_URL_RE = re.compile(
    r"https?://(?:www\.)?threads\.(?:com|net)/(?:@(?P<handle>[A-Za-z0-9._-]+)/post/|t/)(?P<code>[A-Za-z0-9_-]+)",
    re.IGNORECASE,
)

# Files/prefixes that contain private DMs or non-post account metadata and MUST be skipped
_SKIP_PATH_FRAGMENTS = (
    "messages/",
    "inbox/",
    "ads_information/",
    "login_and_profile_creation/",
    "settings/",
    "media/",
    "personal_information.json",
    "followers.json",
    "following.json",
    "recently_unfollowed_profiles.json",
    "interest_feeds_on_threads.json",
    "not_interested",
    "your_drafts.json",
    "archived_threads.json",
)


def decode_meta_mojibake(text: str) -> str:
    """Idempotently repair Meta JSON UTF-8 bytes encoded as Latin-1 code points.

    Clean UTF-8 strings (ASCII, Chinese, Emoji) are returned untouched.
    Mixed strings containing both clean Unicode and mojibake segments are repaired chunk-by-chunk.
    """
    if not text or not any(0x80 <= ord(ch) <= 0xFF for ch in text):
        return text

    # Fast path: whole string is pure Latin-1 codepoints representing UTF-8 bytes
    try:
        repaired = text.encode("latin-1").decode("utf-8")
        return repaired
    except (UnicodeEncodeError, UnicodeDecodeError):
        pass

    # Fallback: repair contiguous Latin-1 byte runs inside mixed Unicode strings
    def _repair_chunk(match: re.Match[str]) -> str:
        chunk = match.group(0)
        try:
            return chunk.encode("latin-1").decode("utf-8")
        except (UnicodeEncodeError, UnicodeDecodeError):
            return chunk

    return _LATIN1_CHUNK_RE.sub(_repair_chunk, text)


def _format_unix_utc(ts: Any) -> tuple[str, int | None]:
    try:
        val = int(float(ts))
    except (TypeError, ValueError):
        return "", None
    if val <= 0:
        return "", None
    if val > 10**12:
        val //= 1000
    try:
        dt = datetime.datetime.fromtimestamp(val, tz=datetime.timezone.utc)
        return dt.strftime("%Y-%m-%d %H:%M UTC"), val
    except (OverflowError, OSError, ValueError):
        return "", None


def _extract_code_and_handle(url: str) -> tuple[str, str]:
    m = _POST_URL_RE.search(url or "")
    if not m:
        return "", ""
    return (m.group("code") or "").strip(), (m.group("handle") or "").strip()


def _parse_saved_threads_json(data: Any) -> list[tuple[ThreadGroup, int | None]]:
    """Parse ``threads/saved_threads.json`` (list[dict]) or legacy ``saved_posts.json``."""
    items_out: list[tuple[ThreadGroup, int | None]] = []

    if isinstance(data, list):
        for entry in data:
            if not isinstance(entry, dict):
                continue
            ts_str, ts_epoch = _format_unix_utc(entry.get("timestamp"))
            url = ""
            caption = ""
            owner = ""
            for lv in entry.get("label_values") or []:
                if not isinstance(lv, dict):
                    continue
                label = str(lv.get("label") or "").strip().lower()
                title = str(lv.get("title") or "").strip().lower()
                if label == "url":
                    url = str(lv.get("href") or lv.get("value") or "").strip()
                elif label == "caption":
                    caption = decode_meta_mojibake(str(lv.get("value") or "")).strip()
                elif title == "owner":
                    for sub in lv.get("dict") or []:
                        if isinstance(sub, dict):
                            cand = decode_meta_mojibake(str(sub.get("value") or "")).strip()
                            if cand:
                                owner = cand.lstrip("@")
                                break

            code, handle_from_url = _extract_code_and_handle(url)
            if not code:
                continue
            username = owner or handle_from_url
            canonical_url = (
                f"https://www.threads.com/@{username}/post/{code}"
                if username
                else (url.replace("threads.net", "threads.com") or f"https://www.threads.com/t/{code}")
            )
            post = Post(
                code=code,
                pk="",
                author=Author(username=username),
                text=caption,
                timestamp=ts_str,
                url=canonical_url,
                metrics=Metrics(),
            )
            items_out.append((ThreadGroup(items=[post]), ts_epoch))
        return items_out

    # Legacy Meta export wrapper: {"saved_saved_media": [{"title": ..., "string_map_data": ...}]}
    if isinstance(data, dict) and isinstance(data.get("saved_saved_media"), list):
        for entry in data["saved_saved_media"]:
            if not isinstance(entry, dict):
                continue
            username = decode_meta_mojibake(str(entry.get("title") or "")).strip().lstrip("@")
            smap = entry.get("string_map_data") or {}
            saved_on = smap.get("Saved on") or smap.get("Time") or {}
            url = str(saved_on.get("href") or "").strip()
            ts_str, ts_epoch = _format_unix_utc(saved_on.get("timestamp"))
            code, handle_from_url = _extract_code_and_handle(url)
            if not code:
                continue
            eff_user = username or handle_from_url
            canonical_url = (
                f"https://www.threads.com/@{eff_user}/post/{code}"
                if eff_user
                else f"https://www.threads.com/t/{code}"
            )
            post = Post(
                code=code,
                pk="",
                author=Author(username=eff_user),
                text="",
                timestamp=ts_str,
                url=canonical_url,
                metrics=Metrics(),
            )
            items_out.append((ThreadGroup(items=[post]), ts_epoch))
    return items_out


def _parse_liked_threads_json(data: Any) -> list[tuple[ThreadGroup, int | None]]:
    """Parse ``threads/liked_threads.json`` (metadata only; never stores '👍' as text)."""
    if not isinstance(data, dict):
        return []
    raw_list = data.get("text_post_app_media_likes")
    if not isinstance(raw_list, list):
        return []

    items_out: list[tuple[ThreadGroup, int | None]] = []
    for entry in raw_list:
        if not isinstance(entry, dict):
            continue
        title_author = decode_meta_mojibake(str(entry.get("title") or "")).strip().lstrip("@")
        for sld in entry.get("string_list_data") or []:
            if not isinstance(sld, dict):
                continue
            href = str(sld.get("href") or "").strip()
            code, handle_from_url = _extract_code_and_handle(href)
            if not code:
                continue
            username = title_author or handle_from_url
            ts_str, ts_epoch = _format_unix_utc(sld.get("timestamp"))
            canonical_url = (
                f"https://www.threads.com/@{username}/post/{code}"
                if username
                else href.replace("threads.net", "threads.com")
            )
            # Intentionally set text="" so the fixed "👍" value never pollutes FTS5 or overwrites saved Caption
            post = Post(
                code=code,
                pk="",
                author=Author(username=username),
                text="",
                timestamp=ts_str,
                url=canonical_url,
                metrics=Metrics(),
            )
            items_out.append((ThreadGroup(items=[post]), ts_epoch))
    return items_out


def _parse_threads_and_replies_json(data: Any) -> list[tuple[ThreadGroup, int | None]]:
    """Parse ``threads/threads_and_replies.json`` with deterministic idempotent synthetic codes."""
    if not isinstance(data, dict):
        return []
    raw_list = data.get("text_post_app_text_posts")
    if not isinstance(raw_list, list):
        return []

    items_out: list[tuple[ThreadGroup, int | None]] = []
    for entry in raw_list:
        if not isinstance(entry, dict):
            continue
        media_entries = entry.get("media") or []
        if not isinstance(media_entries, list) or not media_entries:
            continue

        texts: list[str] = []
        media_objs: list[Media] = []
        first_ts: Any = entry.get("creation_timestamp")
        for m in media_entries:
            if not isinstance(m, dict):
                continue
            if first_ts is None and m.get("creation_timestamp") is not None:
                first_ts = m.get("creation_timestamp")
            t = decode_meta_mojibake(str(m.get("title") or "")).strip()
            if t and t not in texts:
                texts.append(t)
            uri = str(m.get("uri") or "").strip()
            if uri:
                kind = "video" if uri.lower().endswith((".mp4", ".mov", ".webm")) else "image"
                media_objs.append(Media(url=uri, kind=kind))

        if not texts and entry.get("title"):
            top_t = decode_meta_mojibake(str(entry.get("title") or "")).strip()
            if top_t:
                texts.append(top_t)

        body = "\n".join(texts).strip()
        if not body and not media_objs:
            continue
        ts_str, ts_epoch = _format_unix_utc(first_ts)
        first_uri = media_objs[0].url if media_objs else ""
        digest = hashlib.sha256(
            f"{ts_epoch or 0}|{body}|{first_uri}".encode("utf-8")
        ).hexdigest()[:10]
        synth_code = f"export-self-{ts_epoch or 0}-{digest}"
        post = Post(
            code=synth_code,
            pk="",
            author=Author(username="self"),
            text=body,
            timestamp=ts_str,
            url="",
            metrics=Metrics(),
            media=media_objs,
        )
        items_out.append((ThreadGroup(items=[post]), ts_epoch))
    return items_out


def _should_skip_member(rel_path: str) -> bool:
    norm = rel_path.replace("\\", "/").lower().lstrip("./")
    if not norm.endswith(".json"):
        return True
    return any(frag in norm for frag in _SKIP_PATH_FRAGMENTS)


def _classify_json_payload(filename: str, data: Any) -> str | None:
    """Identify which supported Meta export dataset a JSON file represents."""
    name = filename.lower()
    if isinstance(data, dict):
        if "text_post_app_media_likes" in data:
            return "liked"
        if "text_post_app_text_posts" in data:
            return "threads"
        if "saved_saved_media" in data:
            return "saved"
    if isinstance(data, list) and ("saved_threads" in name or "saved_posts" in name):
        return "saved"
    if isinstance(data, list) and data and isinstance(data[0], dict) and "label_values" in data[0]:
        return "saved"
    return None


@dataclass
class ExportImportReport:
    source_path: str
    db_path: str
    files_processed: list[str] = field(default_factory=list)
    files_skipped: int = 0
    per_scope: dict[str, dict[str, int]] = field(default_factory=dict)
    total_posts_in_db: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "sourcePath": self.source_path,
            "dbPath": self.db_path,
            "filesProcessed": self.files_processed,
            "filesSkipped": self.files_skipped,
            "imported": self.per_scope,
            "totalPosts": self.total_posts_in_db,
        }


def import_meta_export(
    source: Path | str,
    store: ArchiveStore,
    *,
    scopes: set[str] | None = None,
) -> ExportImportReport:
    """Import a Meta Threads official export (ZIP, extracted dir, or single JSON) into ArchiveStore."""
    src_path = Path(source).expanduser()
    if not src_path.exists():
        raise InvalidInputError(f"Export path does not exist: {src_path}")

    allowed_scopes = scopes or {"saved", "liked", "threads"}
    candidates: list[tuple[str, bytes]] = []
    skipped = 0

    if src_path.is_file() and src_path.suffix.lower() == ".zip":
        try:
            with zipfile.ZipFile(src_path, "r") as zf:
                for info in zf.infolist():
                    if info.is_dir():
                        continue
                    if _should_skip_member(info.filename):
                        skipped += 1
                        continue
                    candidates.append((info.filename, zf.read(info)))
        except zipfile.BadZipFile:
            raise InvalidInputError(f"Invalid ZIP archive: {src_path}") from None
    elif src_path.is_dir():
        for file_p in sorted(src_path.rglob("*.json")):
            rel = str(file_p.relative_to(src_path))
            if _should_skip_member(rel):
                skipped += 1
                continue
            candidates.append((rel, file_p.read_bytes()))
    elif src_path.is_file() and src_path.suffix.lower() == ".json":
        candidates.append((src_path.name, src_path.read_bytes()))
    else:
        raise InvalidInputError(
            f"Unsupported export input: {src_path} (expected .zip, directory, or .json file)."
        )

    # Process saved -> liked -> threads so saved captions + liked handles merge deterministically
    classified: list[tuple[int, str, str, Any]] = []
    order_rank = {"saved": 0, "liked": 1, "threads": 2}
    for rel_name, raw_bytes in candidates:
        try:
            payload = json.loads(raw_bytes.decode("utf-8"))
        except Exception:
            skipped += 1
            continue
        scope = _classify_json_payload(Path(rel_name).name, payload)
        if scope is None or scope not in allowed_scopes:
            skipped += 1
            continue
        classified.append((order_rank[scope], rel_name, scope, payload))

    classified.sort(key=lambda item: (item[0], item[1]))
    report = ExportImportReport(
        source_path=str(src_path),
        db_path=str(store.db_path),
        files_skipped=skipped,
    )

    for _, rel_name, scope, payload in classified:
        if scope == "saved":
            parsed_rows = _parse_saved_threads_json(payload)
        elif scope == "liked":
            parsed_rows = _parse_liked_threads_json(payload)
        else:
            parsed_rows = _parse_threads_and_replies_json(payload)

        added = 0
        updated = 0
        with store._conn:
            for grp, ts_epoch in parsed_rows:
                is_new = store.upsert_group(
                    grp,
                    scope=scope,
                    source="meta_export",
                    sort_order=ts_epoch if ts_epoch is not None else 0,
                )
                if is_new:
                    added += 1
                else:
                    updated += 1

        report.files_processed.append(rel_name)
        sc_stat = report.per_scope.setdefault(scope, {"parsed": 0, "added": 0, "updated": 0})
        sc_stat["parsed"] += len(parsed_rows)
        sc_stat["added"] += added
        sc_stat["updated"] += updated

    report.total_posts_in_db = store.stats()["totalPosts"]
    return report
