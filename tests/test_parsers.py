"""Offline fixture tests for SSR, JSON-LD, search, CDN pagination discovery, and zero-login isolation."""

from __future__ import annotations

import io
from pathlib import Path
from unittest import mock

from threads_cli.client import ThreadsClient
from threads_cli.config import get_session_path
from threads_cli.graphql import discover_saved_pagination_query, extract_cdn_js_urls
from threads_cli.parser import (
    extract_ld_post,
    extract_saved_media_from_html,
    extract_threads_from_html,
    filter_groups,
    find_parent_posts,
    to_traditional_hint,
)
from threads_cli.ssr import clean_threads_url, extract_auth_tokens_from_html


def test_saved_ssr_fixture_and_cdn_pagination_discovery(fixtures_dir: Path) -> None:
    html = (fixtures_dir / "saved_ssr_sample.html").read_text(encoding="utf-8")
    groups, pinfo = extract_saved_media_from_html(html)
    assert len(groups) == 2
    assert groups[0].items[0].code == "SYNTH_SAVED_01"
    assert groups[0].items[0].media[0].kind == "image"
    # Second item has empty caption, quoted fallback text, and video media
    assert "[Quoted @carol_orig]" in groups[1].items[0].text
    assert groups[1].items[0].media[0].kind == "video"
    assert pinfo["has_next_page"] is True
    assert pinfo["end_cursor"] == "CURSOR_PAGE_2_OPAQUE"

    tokens = extract_auth_tokens_from_html(html, {"csrftoken": "DUMMY_CSRF"})
    assert tokens["lsd"] == "SYNTHETIC_LSD_TOKEN_123"
    assert tokens["fb_dtsg"] == "SYNTHETIC_DTSG_TOKEN_456"
    assert tokens["actor_id"] == "9900112233"
    assert tokens["jazoest"].startswith("2")

    # CDN URL extractor must handle URLs containing the letter 's'
    js_urls = extract_cdn_js_urls(html)
    assert js_urls == [
        "https://static.cdninstagram.com/rsrc.php/v4iS824/yA/l/en_US/saved_s_bundle.js?_nc_x=synthetic&v=1"
    ]

    class _FakeResp(io.BytesIO):
        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *args: object) -> None:
            pass

    fake_bundle = b'__d("Q",[],function(){return{id:"7766554433221100",name:"BarcelonaSavedPostsPaginationQuery"};});'
    with mock.patch("threads_cli.graphql.urllib.request.urlopen", return_value=_FakeResp(fake_bundle)):
        fname, qid, bvars = discover_saved_pagination_query(html)
    assert fname == "BarcelonaSavedPostsPaginationQuery"
    assert qid == "7766554433221100"
    assert bvars["__relay_internal__pv__BarcelonaIsLoggedInrelayprovider"] is True


def test_post_ld_and_parent_chain_parsing(fixtures_dir: Path) -> None:
    html = (fixtures_dir / "post_ld_sample.html").read_text(encoding="utf-8")
    groups = extract_threads_from_html(html)
    detail = extract_ld_post(html)
    assert detail is not None
    assert detail.post.code == "SYNTH_CHILD_02"
    assert detail.post.metrics.views == 512
    assert len(detail.comments) == 1
    assert detail.comments[0].username == "commenter_one"

    parents = find_parent_posts(groups, detail.post.code)
    assert len(parents) == 1
    assert parents[0].code == "SYNTH_PARENT_01"


def test_search_ssr_and_s2t_filter(fixtures_dir: Path) -> None:
    html = (fixtures_dir / "search_ssr_sample.html").read_text(encoding="utf-8")
    groups = extract_threads_from_html(html)
    assert len(groups) == 1
    assert to_traditional_hint("AI产品经理") == "AI產品經理"
    matched = filter_groups(groups, ["产品经理"])
    assert len(matched) == 1


def test_clean_threads_url_normalization() -> None:
    raw = "Https://threads.net/@alice/post/ABC123?xmt=foo&slof=1 trailing text"
    assert clean_threads_url(raw) == "https://www.threads.com/@alice/post/ABC123"


def test_public_post_never_reads_corrupt_session_file(fixtures_dir: Path) -> None:
    """Prove zero-login isolation: corrupt session.json cannot affect public commands."""
    sess = get_session_path()
    sess.parent.mkdir(parents=True, exist_ok=True)
    sess.write_text("{corrupt-json-not-valid", encoding="utf-8")

    html = (fixtures_dir / "post_ld_sample.html").read_text(encoding="utf-8")

    class _FakeResp(io.BytesIO):
        def geturl(self) -> str:
            return "https://www.threads.com/@reply_author/post/SYNTH_CHILD_02"

        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *args: object) -> None:
            pass

    client = ThreadsClient()
    with mock.patch("threads_cli.client.urllib.request.urlopen", return_value=_FakeResp(html.encode("utf-8"))):
        detail = client.fetch_post("https://www.threads.com/@reply_author/post/SYNTH_CHILD_02")
    assert detail.post.code == "SYNTH_CHILD_02"
    assert len(detail.parent_posts) == 1
