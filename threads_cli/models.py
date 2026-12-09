"""Typed data models for threads-cli."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Author:
    username: str
    full_name: str = ""
    user_id: str = ""


@dataclass
class Metrics:
    likes: int = 0
    replies: int = 0
    reposts: int = 0
    quotes: int = 0
    views: int = 0


@dataclass
class Media:
    url: str
    kind: str = "image"  # image | video


@dataclass
class Post:
    code: str
    pk: str
    author: Author
    text: str
    timestamp: str = ""
    url: str = ""
    metrics: Metrics = field(default_factory=Metrics)
    media: list[Media] = field(default_factory=list)


@dataclass
class Comment:
    username: str
    text: str
    timestamp: str = ""
    likes: int = 0
    url: str = ""
    media: list[Media] = field(default_factory=list)


@dataclass
class PostDetail:
    post: Post
    parent_posts: list[Post] = field(default_factory=list)
    comments: list[Comment] = field(default_factory=list)


@dataclass
class ThreadGroup:
    items: list[Post] = field(default_factory=list)


@dataclass
class PageResult:
    groups: list[ThreadGroup] = field(default_factory=list)
    next_cursor: str | None = None
    has_next_page: bool = False
    early_stopped: bool = False
    warnings: list[str] = field(default_factory=list)


@dataclass
class SessionKeyStatus:
    name: str
    present: bool
    length: int
    domain: str = ""
    expires_utc: str | None = None
    expired: bool = False
    http_only: bool | None = None
    secure: bool | None = None


@dataclass
class SessionSummary:
    session_file: str
    exists: bool
    file_mode: str | None
    permission_ok: bool | None
    source_format: str | None
    imported_at_utc: str | None
    domains: list[str]
    key_count: int
    keys: dict[str, SessionKeyStatus]
    missing_recommended_keys: list[str]
    expired_keys: list[str]
    curl_cffi_available: bool
    curl_cffi_version: str | None
    import_source: str | None = None
