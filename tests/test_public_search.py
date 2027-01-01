"""Offline regression checks for the anonymous mobile search service."""

import json
from http.client import HTTPConnection
from http.server import HTTPServer
from pathlib import Path
from threading import Thread
from unittest.mock import patch

import pytest

from threads_cli.exceptions import RateLimitError
from threads_cli.models import Author, PageResult, Post, ThreadGroup

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def service(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT))
    from search_service.api import search

    monkeypatch.setattr(search, "allow_request", lambda: True)
    return search


def request(service, data, origin=None, method="POST"):
    with HTTPServer(("127.0.0.1", 0), service.handler) as server:
        worker = Thread(target=server.handle_request, daemon=True)
        worker.start()
        conn = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        headers = {"Origin": origin or service.ORIGIN, "Content-Type": "application/json"}
        conn.request(method, "/api/search", json.dumps(data), headers)
        response = conn.getresponse()
        raw = response.read()
        conn.close()
        worker.join(timeout=3)
        return response, json.loads(raw) if raw else None


def test_only_public_query_fields(service):
    post = Post("POST_1", "private-id", Author("demo", user_id="123"), "咖啡")
    bad = Post("bad/code", "other", Author("demo"), "ignored")
    page = PageResult(groups=[ThreadGroup([p]) for p in [post, post, bad]])
    with patch.object(service.ThreadsClient, "search", return_value=page) as search:
        response, result = request(service, {"q": " 咖啡 ", "recent": True})
    search.assert_called_once_with("咖啡", limit=12, auth=False, recent=True, auto_fallback=False)
    assert response.status == 200
    assert response.headers.get("Cache-Control") == "no-store"
    assert result == {"posts": [{"code": "POST_1", "user": "demo", "text": "咖啡", "time": ""}]}


@pytest.mark.parametrize(
    "data",
    [
        {},
        [],
        {"q": "  "},
        {"q": "a" * 101},
        {"q": "x", "recent": 1},
        {"q": "x", "auth": True},
        {"q": "x", "file": "test"},
        {"q": "x\nfoo"},
    ],
)
def test_bad_input_never_contacts_threads(service, data):
    with patch.object(service.ThreadsClient, "search") as search:
        assert request(service, data)[0].status == 400
        search.assert_not_called()


def test_origin_and_preflight(service):
    with patch.object(service.ThreadsClient, "search") as search:
        response, _ = request(service, {}, method="OPTIONS")
        assert response.status == 204
        assert response.headers["Access-Control-Allow-Origin"] == service.ORIGIN
        response, _ = request(service, {"q": "x"}, origin="https://example.com")
        assert response.status == 403
        assert "Access-Control-Allow-Origin" not in response.headers
        search.assert_not_called()


@pytest.mark.parametrize(
    "exc, status", [(RateLimitError("internal"), 429), (ValueError("internal"), 502)]
)
def test_error_is_sanitized(service, exc, status):
    with patch.object(service.ThreadsClient, "search", side_effect=exc) as search:
        response, result = request(service, {"q": "test"})
        assert response.status == status
        assert "internal" not in str(result)
        search.assert_called_once()


def test_search_and_archive_isolation():
    archive = (ROOT / "web/index.html").read_text()
    page = (ROOT / "web/search.html").read_text()
    script = (ROOT / "web/search.js").read_text()
    assert "connect-src 'none'" in archive and "search.js" not in archive
    assert 'id="public-start-form"' in archive and 'href="./search.html"' in archive
    assert "connect-src https://threads-search-zou-handy.vercel.app/api/search;" in page
    assert "app.js" not in page and "parser.js" not in page
    assert "indexedDB" not in script and ".innerHTML" not in script
    assert 'credentials: "omit"' in script and 'referrerPolicy: "no-referrer"' in script
