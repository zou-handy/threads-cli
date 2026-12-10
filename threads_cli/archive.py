"""Local SQLite + FTS5 (trigram) archive and millisecond offline search engine.

Stores deduplicated Threads posts keyed by ``code`` under
``$XDG_DATA_HOME/threads-cli/archive.db`` (default ``~/.local/share/threads-cli/archive.db``)
with owner-only permissions (0700 dir / 0600 DB file). Supports multi-scope membership
(``saved``, ``liked``, ``threads``, ``imported``), incremental sync watermarks, and
hybrid trigram FTS5 + short-token substring search (handling both CJK and English).
"""

from __future__ import annotations

import datetime
import json
import os
import sqlite3
import stat
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from .exceptions import InvalidInputError
from .models import Author, Media, Metrics, Post, ThreadGroup
from .parser import to_traditional_hint
from .serialization import post_to_dict

_OWNER_ONLY_DIR = 0o700
_OWNER_ONLY_FILE = 0o600

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS posts (
    code TEXT PRIMARY KEY,
    pk TEXT NOT NULL DEFAULT '',
    username TEXT NOT NULL DEFAULT '',
    full_name TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    timestamp TEXT NOT NULL DEFAULT '',
    taken_at INTEGER,
    url TEXT NOT NULL DEFAULT '',
    likes INTEGER NOT NULL DEFAULT 0,
    replies INTEGER NOT NULL DEFAULT 0,
    reposts INTEGER NOT NULL DEFAULT 0,
    quotes INTEGER NOT NULL DEFAULT 0,
    media_json TEXT NOT NULL DEFAULT '[]',
    thread_items_json TEXT NOT NULL DEFAULT '[]',
    first_seen_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS post_scopes (
    code TEXT NOT NULL REFERENCES posts(code) ON DELETE CASCADE,
    scope TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'live',
    collected_at TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (code, scope)
);

CREATE INDEX IF NOT EXISTS idx_post_scopes_scope_order
    ON post_scopes(scope, sort_order DESC, collected_at DESC);

CREATE TABLE IF NOT EXISTS sync_watermarks (
    scope TEXT PRIMARY KEY,
    latest_code TEXT,
    latest_timestamp TEXT,
    last_sync_at TEXT NOT NULL,
    total_synced INTEGER NOT NULL DEFAULT 0,
    last_added INTEGER NOT NULL DEFAULT 0,
    last_early_stopped INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS post_embeddings (
    code TEXT NOT NULL REFERENCES posts(code) ON DELETE CASCADE,
    model TEXT NOT NULL,
    text_hash TEXT NOT NULL,
    dim INTEGER NOT NULL,
    vec_blob BLOB NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (code, model)
);

CREATE INDEX IF NOT EXISTS idx_post_embeddings_model
    ON post_embeddings(model);

CREATE VIRTUAL TABLE IF NOT EXISTS posts_fts USING fts5(
    code UNINDEXED,
    username,
    full_name,
    text,
    tokenize='trigram'
);
"""


def _utc_now_iso() -> str:
    return datetime.datetime.now(tz=datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_epoch(timestamp: str) -> int | None:
    raw = (timestamp or "").strip()
    if not raw:
        return None
    for fmt in ("%Y-%m-%d %H:%M UTC", "%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%d %H:%M:%S UTC"):
        try:
            dt = datetime.datetime.strptime(raw, fmt).replace(tzinfo=datetime.timezone.utc)
            return int(dt.timestamp())
        except ValueError:
            continue
    return None


def _ensure_owner_only_db_path(db_path: Path) -> None:
    parent = db_path.parent
    parent.mkdir(mode=_OWNER_ONLY_DIR, parents=True, exist_ok=True)
    try:
        os.chmod(str(parent), _OWNER_ONLY_DIR)
    except OSError:
        pass

    if db_path.is_symlink():
        raise InvalidInputError(
            "Refusing to open archive database through a symbolic link; remove the symlink first."
        )

    if not db_path.exists():
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
        try:
            fd = os.open(str(db_path), flags, _OWNER_ONLY_FILE)
        except FileExistsError:
            pass
        else:
            try:
                fchmod = getattr(os, "fchmod", None)
                if fchmod is not None:
                    fchmod(fd, _OWNER_ONLY_FILE)
            finally:
                os.close(fd)
    try:
        os.chmod(str(db_path), _OWNER_ONLY_FILE)
    except OSError:
        pass


def _fts5_quote(term: str) -> str:
    return '"' + term.replace('"', '""') + '"'


class ArchiveStore:
    """Owner-only local SQLite + FTS5 archive store for Threads posts."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path.expanduser()
        _ensure_owner_only_db_path(self.db_path)
        self._conn = sqlite3.connect(str(self.db_path))
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        self._conn.execute("PRAGMA journal_mode = DELETE")
        self._conn.executescript(_SCHEMA_SQL)
        self._conn.commit()
        try:
            os.chmod(str(self.db_path), _OWNER_ONLY_FILE)
        except OSError:
            pass

    def close(self) -> None:
        self._conn.close()

    def __enter__(self) -> ArchiveStore:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def existing_codes_in_scope(self, scope: str) -> set[str]:
        rows = self._conn.execute(
            "SELECT code FROM post_scopes WHERE scope = ?", (scope,)
        ).fetchall()
        return {str(r["code"]) for r in rows}

    def has_code_in_scope(self, code: str, scope: str) -> bool:
        row = self._conn.execute(
            "SELECT 1 FROM post_scopes WHERE code = ? AND scope = ? LIMIT 1",
            (code, scope),
        ).fetchone()
        return row is not None

    def upsert_group(
        self,
        group: ThreadGroup,
        *,
        scope: str,
        source: str = "live",
        collected_at: str | None = None,
        sort_order: int | None = None,
    ) -> bool:
        """Upsert a ThreadGroup into ``posts``, ``post_scopes``, and ``posts_fts``.

        Returns True if the post was newly added to ``scope``, False if already present.
        """
        if not group.items:
            return False
        lead = group.items[0]
        if not lead.code:
            return False

        now = _utc_now_iso()
        col_at = collected_at or now
        taken_at = _parse_epoch(lead.timestamp)
        eff_order = (
            sort_order
            if sort_order is not None
            else (taken_at if taken_at is not None else int(datetime.datetime.now(tz=datetime.timezone.utc).timestamp()))
        )

        media_json = json.dumps(
            [{"url": m.url, "type": m.kind} for m in lead.media], ensure_ascii=False
        )
        thread_items_json = json.dumps(
            [post_to_dict(sub) for sub in group.items[1:]], ensure_ascii=False
        )
        fts_text_parts = [lead.text] + [sub.text for sub in group.items[1:] if sub.text]
        fts_text = "\n".join(p for p in fts_text_parts if p)

        existed_in_scope = self.has_code_in_scope(lead.code, scope)

        # Preserve richer existing text/media/metrics when an offline export only has metadata
        existing = self._conn.execute(
            "SELECT pk, username, full_name, text, timestamp, taken_at, url, "
            "likes, replies, reposts, quotes, media_json, thread_items_json "
            "FROM posts WHERE code = ?",
            (lead.code,),
        ).fetchone()

        if existing is None:
            self._conn.execute(
                """
                INSERT INTO posts (
                    code, pk, username, full_name, text, timestamp, taken_at, url,
                    likes, replies, reposts, quotes, media_json, thread_items_json,
                    first_seen_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    lead.code,
                    lead.pk,
                    lead.author.username,
                    lead.author.full_name,
                    lead.text,
                    lead.timestamp,
                    taken_at,
                    lead.url,
                    lead.metrics.likes,
                    lead.metrics.replies,
                    lead.metrics.reposts,
                    lead.metrics.quotes,
                    media_json,
                    thread_items_json,
                    now,
                    now,
                ),
            )
            eff_username = lead.author.username
            eff_full_name = lead.author.full_name
            eff_fts_text = fts_text
        else:
            eff_pk = lead.pk or str(existing["pk"])
            eff_username = (
                lead.author.username
                if lead.author.username and lead.author.username != "?"
                else str(existing["username"])
            )
            eff_full_name = lead.author.full_name or str(existing["full_name"])
            eff_text = lead.text if len(lead.text) >= len(str(existing["text"])) else str(existing["text"])
            eff_ts = lead.timestamp or str(existing["timestamp"])
            eff_taken = taken_at if taken_at is not None else existing["taken_at"]
            old_url = str(existing["url"])
            new_url = lead.url
            if "/post/" in new_url and "/post/" not in old_url:
                eff_url = new_url
            elif "/post/" in old_url and "/post/" not in new_url:
                eff_url = old_url
            else:
                eff_url = new_url or old_url
            eff_likes = max(lead.metrics.likes, int(existing["likes"]))
            eff_replies = max(lead.metrics.replies, int(existing["replies"]))
            eff_reposts = max(lead.metrics.reposts, int(existing["reposts"]))
            eff_quotes = max(lead.metrics.quotes, int(existing["quotes"]))
            eff_media = media_json if lead.media else str(existing["media_json"])
            eff_thread_items = (
                thread_items_json if len(group.items) > 1 else str(existing["thread_items_json"])
            )
            self._conn.execute(
                """
                UPDATE posts SET
                    pk = ?, username = ?, full_name = ?, text = ?, timestamp = ?,
                    taken_at = ?, url = ?, likes = ?, replies = ?, reposts = ?, quotes = ?,
                    media_json = ?, thread_items_json = ?, updated_at = ?
                WHERE code = ?
                """,
                (
                    eff_pk,
                    eff_username,
                    eff_full_name,
                    eff_text,
                    eff_ts,
                    eff_taken,
                    eff_url,
                    eff_likes,
                    eff_replies,
                    eff_reposts,
                    eff_quotes,
                    eff_media,
                    eff_thread_items,
                    now,
                    lead.code,
                ),
            )
            eff_fts_text = eff_text if len(eff_text) >= len(fts_text) else fts_text

        self._conn.execute(
            """
            INSERT INTO post_scopes (code, scope, source, collected_at, sort_order)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(code, scope) DO UPDATE SET
                source = CASE WHEN post_scopes.source = 'live' THEN post_scopes.source ELSE excluded.source END,
                sort_order = MAX(post_scopes.sort_order, excluded.sort_order)
            """,
            (lead.code, scope, source, col_at, eff_order),
        )

        # Keep FTS5 table cleanly synced without duplicate rows
        self._conn.execute("DELETE FROM posts_fts WHERE code = ?", (lead.code,))
        self._conn.execute(
            "INSERT INTO posts_fts (code, username, full_name, text) VALUES (?, ?, ?, ?)",
            (lead.code, eff_username, eff_full_name, eff_fts_text),
        )
        return not existed_in_scope

    def upsert_groups(
        self,
        groups: list[ThreadGroup],
        *,
        scope: str,
        source: str = "live",
        base_order: int | None = None,
    ) -> tuple[int, int]:
        """Batch-upsert groups in a single transaction. Returns ``(added, updated)``."""
        added = 0
        updated = 0
        now_ts = (
            base_order
            if base_order is not None
            else int(datetime.datetime.now(tz=datetime.timezone.utc).timestamp())
        )
        total = len(groups)
        with self._conn:
            for idx, grp in enumerate(groups):
                # Preserve newest-first server order when timestamps are missing or equal
                order_hint = now_ts + (total - idx)
                is_new = self.upsert_group(
                    grp, scope=scope, source=source, sort_order=order_hint
                )
                if is_new:
                    added += 1
                else:
                    updated += 1
        return added, updated

    def record_sync_watermark(
        self,
        scope: str,
        *,
        latest_code: str | None,
        latest_timestamp: str | None,
        added: int,
        early_stopped: bool,
    ) -> None:
        now = _utc_now_iso()
        total_row = self._conn.execute(
            "SELECT COUNT(*) AS cnt FROM post_scopes WHERE scope = ?", (scope,)
        ).fetchone()
        total_cnt = int(total_row["cnt"]) if total_row else 0
        with self._conn:
            self._conn.execute(
                """
                INSERT INTO sync_watermarks (
                    scope, latest_code, latest_timestamp, last_sync_at,
                    total_synced, last_added, last_early_stopped
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(scope) DO UPDATE SET
                    latest_code = COALESCE(excluded.latest_code, sync_watermarks.latest_code),
                    latest_timestamp = COALESCE(excluded.latest_timestamp, sync_watermarks.latest_timestamp),
                    last_sync_at = excluded.last_sync_at,
                    total_synced = excluded.total_synced,
                    last_added = excluded.last_added,
                    last_early_stopped = excluded.last_early_stopped
                """,
                (
                    scope,
                    latest_code,
                    latest_timestamp,
                    now,
                    total_cnt,
                    added,
                    1 if early_stopped else 0,
                ),
            )

    def _scopes_for_codes(self, codes: list[str]) -> dict[str, list[str]]:
        unique_codes = list(dict.fromkeys(codes))
        if not unique_codes:
            return {}
        mapping: dict[str, list[str]] = {}
        chunk_size = 500
        for start in range(0, len(unique_codes), chunk_size):
            chunk = unique_codes[start : start + chunk_size]
            placeholders = ",".join("?" for _ in chunk)
            rows = self._conn.execute(
                f"SELECT code, scope FROM post_scopes WHERE code IN ({placeholders}) ORDER BY scope",
                chunk,
            ).fetchall()
            for row in rows:
                mapping.setdefault(str(row["code"]), []).append(str(row["scope"]))
        return mapping

    def _run_search_query(
        self,
        query: str,
        *,
        scope: str = "all",
        author: str | None = None,
        limit: int = 20,
    ) -> list[sqlite3.Row]:
        terms = [t for t in query.strip().split() if t]
        long_terms = [t for t in terms if len(t) >= 3]
        short_terms = [t for t in terms if len(t) < 3]

        sql_parts = ["SELECT DISTINCT p.* FROM posts p"]
        params: list[Any] = []
        where: list[str] = []

        if long_terms:
            sql_parts.append("JOIN posts_fts f ON f.code = p.code")
            fts_expr = " ".join(_fts5_quote(t) for t in long_terms)
            where.append("posts_fts MATCH ?")
            params.append(fts_expr)

        if scope and scope != "all":
            sql_parts.append("JOIN post_scopes ps ON ps.code = p.code")
            where.append("ps.scope = ?")
            params.append(scope)

        for st in short_terms:
            like_val = f"%{st.lower()}%"
            where.append(
                "(LOWER(p.text) LIKE ? OR LOWER(p.username) LIKE ? OR LOWER(p.full_name) LIKE ?)"
            )
            params.extend([like_val, like_val, like_val])

        if author and author.strip():
            clean_author = author.lstrip("@").strip().lower()
            where.append("LOWER(p.username) = ?")
            params.append(clean_author)

        if where:
            sql_parts.append("WHERE " + " AND ".join(where))

        if scope and scope != "all":
            sql_parts.append("ORDER BY ps.sort_order DESC, p.updated_at DESC")
        else:
            sql_parts.append("ORDER BY COALESCE(p.taken_at, 0) DESC, p.updated_at DESC")

        if limit > 0:
            sql_parts.append("LIMIT ?")
            params.append(limit)

        sql = " ".join(sql_parts)
        return self._conn.execute(sql, params).fetchall()

    def _rows_to_records(self, rows: list[sqlite3.Row]) -> list[dict[str, Any]]:
        codes = [str(r["code"]) for r in rows]
        scope_map = self._scopes_for_codes(codes)
        results: list[dict[str, Any]] = []
        for row in rows:
            code = str(row["code"])
            try:
                media = json.loads(row["media_json"]) if row["media_json"] else []
            except Exception:
                media = []
            try:
                thread_items = (
                    json.loads(row["thread_items_json"]) if row["thread_items_json"] else []
                )
            except Exception:
                thread_items = []
            item: dict[str, Any] = {
                "username": str(row["username"]),
                "fullName": str(row["full_name"]),
                "code": code,
                "pk": str(row["pk"]),
                "timestamp": str(row["timestamp"]),
                "text": str(row["text"]),
                "likes": int(row["likes"]),
                "replies": int(row["replies"]),
                "reposts": int(row["reposts"]),
                "quotes": int(row["quotes"]),
                "url": str(row["url"]),
                "media": media,
                "scopes": scope_map.get(code, []),
            }
            if thread_items:
                item["threadItems"] = thread_items
            results.append(item)
        return results

    @staticmethod
    def build_embed_text(record: dict[str, Any]) -> str:
        """Build canonical text used for embedding & text_hash calculation."""
        parts: list[str] = []
        lead_text = str(record.get("text") or "").strip()
        if lead_text:
            parts.append(lead_text)
        raw_items = record.get("threadItems")
        if isinstance(raw_items, list):
            for sub in raw_items:
                if isinstance(sub, dict):
                    sub_txt = str(sub.get("text") or "").strip()
                    if sub_txt:
                        parts.append(sub_txt)
        return "\n".join(parts).strip()

    @staticmethod
    def records_to_groups(records: Sequence[dict[str, Any]]) -> list[ThreadGroup]:
        """Convert serialized archive post dicts into ThreadGroup models."""
        groups: list[ThreadGroup] = []
        for rec in records:
            media_objs = [
                Media(url=str(m.get("url", "")), kind=str(m.get("type", "image")))
                for m in rec.get("media", [])
                if isinstance(m, dict) and m.get("url")
            ]
            lead = Post(
                code=str(rec["code"]),
                pk=str(rec["pk"]),
                author=Author(
                    username=str(rec["username"]),
                    full_name=str(rec["fullName"]),
                ),
                text=str(rec["text"]),
                timestamp=str(rec["timestamp"]),
                url=str(rec["url"]),
                metrics=Metrics(
                    likes=int(rec["likes"]),
                    replies=int(rec["replies"]),
                    reposts=int(rec["reposts"]),
                    quotes=int(rec["quotes"]),
                ),
                media=media_objs,
            )
            groups.append(ThreadGroup(items=[lead]))
        return groups

    def search(
        self,
        query: str = "",
        *,
        scope: str = "all",
        author: str | None = None,
        limit: int = 20,
        traditional_fallback: bool = True,
    ) -> list[dict[str, Any]]:
        """Offline millisecond search over local archive (hybrid FTS5 trigram + short-term LIKE)."""
        rows = self._run_search_query(query, scope=scope, author=author, limit=limit)
        if not rows and traditional_fallback and query.strip():
            trad_q = to_traditional_hint(query.strip())
            if trad_q != query.strip():
                rows = self._run_search_query(trad_q, scope=scope, author=author, limit=limit)
        return self._rows_to_records(rows)

    def list_posts_in_scope(
        self,
        *,
        scope: str = "all",
        author: str | None = None,
    ) -> list[dict[str, Any]]:
        """Return all posts in scope (ordered newest-first) for embedding / semantic ops."""
        rows = self._run_search_query("", scope=scope, author=author, limit=0)
        return self._rows_to_records(rows)

    def get_embeddings(
        self,
        model: str,
        codes: Sequence[str] | None = None,
    ) -> dict[str, tuple[str, int, bytes]]:
        """Return cached embeddings ``{code: (text_hash, dim, vec_blob)}`` for ``model``."""
        out: dict[str, tuple[str, int, bytes]] = {}
        if codes is None:
            rows = self._conn.execute(
                "SELECT code, text_hash, dim, vec_blob FROM post_embeddings WHERE model = ?",
                (model,),
            ).fetchall()
            for r in rows:
                out[str(r["code"])] = (str(r["text_hash"]), int(r["dim"]), bytes(r["vec_blob"]))
            return out

        unique_codes = list(dict.fromkeys(codes))
        if not unique_codes:
            return out
        chunk_size = 500
        for start in range(0, len(unique_codes), chunk_size):
            chunk = unique_codes[start : start + chunk_size]
            placeholders = ",".join("?" for _ in chunk)
            rows = self._conn.execute(
                f"SELECT code, text_hash, dim, vec_blob FROM post_embeddings "
                f"WHERE model = ? AND code IN ({placeholders})",
                [model, *chunk],
            ).fetchall()
            for r in rows:
                out[str(r["code"])] = (str(r["text_hash"]), int(r["dim"]), bytes(r["vec_blob"]))
        return out

    def upsert_embeddings(
        self,
        model: str,
        rows: Sequence[tuple[str, str, int, bytes]],
    ) -> int:
        """Batch-upsert ``(code, text_hash, dim, vec_blob)`` rows for ``model`` in one transaction."""
        if not rows:
            return 0
        now = _utc_now_iso()
        params = [
            (code, model, text_hash, int(dim), sqlite3.Binary(vec_blob), now)
            for code, text_hash, dim, vec_blob in rows
        ]
        with self._conn:
            self._conn.executemany(
                """
                INSERT INTO post_embeddings (code, model, text_hash, dim, vec_blob, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(code, model) DO UPDATE SET
                    text_hash = excluded.text_hash,
                    dim = excluded.dim,
                    vec_blob = excluded.vec_blob,
                    updated_at = excluded.updated_at
                """,
                params,
            )
        return len(params)

    def embedding_counts(self) -> dict[str, int]:
        """Return cached embedding row count per model."""
        rows = self._conn.execute(
            "SELECT model, COUNT(*) AS cnt FROM post_embeddings GROUP BY model ORDER BY model"
        ).fetchall()
        return {str(r["model"]): int(r["cnt"]) for r in rows}

    def search_as_groups(
        self,
        query: str = "",
        *,
        scope: str = "all",
        author: str | None = None,
        limit: int = 20,
    ) -> tuple[list[ThreadGroup], list[dict[str, Any]]]:
        """Search local archive returning both ThreadGroup models and serialized dicts."""
        records = self.search(query, scope=scope, author=author, limit=limit)
        return self.records_to_groups(records), records

    def stats(self) -> dict[str, Any]:
        """Return archive statistics, scope counts, watermarks, embeddings, and DB file permissions."""
        total_row = self._conn.execute("SELECT COUNT(*) AS cnt FROM posts").fetchone()
        total_posts = int(total_row["cnt"]) if total_row else 0

        scope_rows = self._conn.execute(
            "SELECT scope, COUNT(*) AS cnt FROM post_scopes GROUP BY scope ORDER BY scope"
        ).fetchall()
        scopes = {str(r["scope"]): int(r["cnt"]) for r in scope_rows}

        wm_rows = self._conn.execute(
            "SELECT scope, latest_code, latest_timestamp, last_sync_at, total_synced, last_added, last_early_stopped "
            "FROM sync_watermarks ORDER BY scope"
        ).fetchall()
        watermarks: dict[str, dict[str, Any]] = {}
        for r in wm_rows:
            watermarks[str(r["scope"])] = {
                "latestCode": r["latest_code"],
                "latestTimestamp": r["latest_timestamp"],
                "lastSyncAt": r["last_sync_at"],
                "totalSynced": int(r["total_synced"]),
                "lastAdded": int(r["last_added"]),
                "lastEarlyStopped": bool(r["last_early_stopped"]),
            }

        embeddings = self.embedding_counts()
        st = os.stat(self.db_path)
        mode = stat.S_IMODE(st.st_mode)
        return {
            "dbPath": str(self.db_path),
            "sizeBytes": int(st.st_size),
            "fileMode": oct(mode),
            "permissionOk": (mode & 0o077) == 0,
            "totalPosts": total_posts,
            "scopes": scopes,
            "watermarks": watermarks,
            "embeddings": embeddings,
        }
