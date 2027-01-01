"""A bounded public-only search endpoint for the Threads mobile web app."""

from __future__ import annotations

import json
import re
from collections import deque
from http.server import BaseHTTPRequestHandler
from threading import BoundedSemaphore, Lock
from time import monotonic

from threads_cli.client import ThreadsClient
from threads_cli.exceptions import RateLimitError
from threads_cli.models import PageResult

ORIGIN = "https://zou-handy.github.io"
LIMIT = 12
# Best-effort per warm instance. Keep timestamps only, never IPs or queries.
_slots = BoundedSemaphore(4)
_lock = Lock()
_times: deque[float] = deque()


def allow_request() -> bool:
    now = monotonic()
    with _lock:
        while _times and now - _times[0] >= 60:
            _times.popleft()
        if len(_times) >= 30:
            return False
        _times.append(now)
        return True


def parse_request(raw: bytes) -> tuple[str, bool]:
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict) or set(data) - {"q", "recent"}:
        raise ValueError
    q = data.get("q")
    recent = data.get("recent", False)
    if not isinstance(q, str) or not isinstance(recent, bool):
        raise ValueError
    q = q.strip()
    if not 1 <= len(q) <= 100 or re.search(r"[\x00-\x1f\x7f\ud800-\udfff]", q):
        raise ValueError
    return q, recent


def public_posts(page: PageResult) -> list[dict[str, str]]:
    posts = []
    seen = set()
    for group in page.groups:
        if not group.items:
            continue
        post = group.items[0]
        code = post.code
        user = post.author.username
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", code) or code in seen:
            continue
        if not re.fullmatch(r"[a-zA-Z0-9_.]{1,64}", user):
            continue
        seen.add(code)
        posts.append(
            {
                "code": code,
                "user": user,
                "text": post.text[:3000],
                "time": post.timestamp[:40],
            }
        )
        if len(posts) == LIMIT:
            break
    return posts


class handler(BaseHTTPRequestHandler):
    def reply(self, status: int, payload: dict | None = None) -> None:
        raw = json.dumps(payload).encode() if payload is not None else b""
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Vary", "Origin")
        if self.headers.get("Origin") == ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "3600")
        if status == 429:
            self.send_header("Retry-After", "60")
        self.end_headers()
        if raw:
            self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self.reply(204 if self.headers.get("Origin") == ORIGIN else 403)

    def do_GET(self) -> None:
        self.reply(405, {"error": "post_required"})

    def do_POST(self) -> None:
        if self.headers.get("Origin") != ORIGIN:
            return self.reply(403, {"error": "origin"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 1024 or self.headers.get_content_type() != "application/json":
                raise ValueError
            q, recent = parse_request(self.rfile.read(length))
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "invalid_query"})
        if not allow_request() or not _slots.acquire(blocking=False):
            return self.reply(429, {"error": "busy"})
        try:
            page = ThreadsClient(timeout=9).search(
                q, limit=LIMIT, recent=recent, auth=False, auto_fallback=False
            )
            posts = public_posts(page)
        except RateLimitError:
            return self.reply(429, {"error": "busy"})
        except Exception:
            # Never relay upstream HTML, exception messages or session metadata.
            return self.reply(502, {"error": "unavailable"})
        finally:
            _slots.release()
        self.reply(200, {"posts": posts})
