"""Tests for `/liked` SSR & pagination discovery, Meta Data Export importer, and mojibake decoding."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path
from unittest import mock

from click.testing import CliRunner

from threads_cli.archive import ArchiveStore
from threads_cli.cli import cli
from threads_cli.client import ThreadsClient
from threads_cli.export_importer import decode_meta_mojibake, import_meta_export
from threads_cli.graphql import discover_liked_pagination_query
from threads_cli.parser import extract_liked_media_from_html


def _to_meta_mojibake(text: str) -> str:
    """Encode clean UTF-8 text into Meta's Latin-1 double-encoded form for synthetic tests."""
    return text.encode("utf-8").decode("latin-1")


def test_decode_meta_mojibake_idempotent_and_mixed() -> None:
    clean_cjk = "产品经理与 AI Agent 收藏备份 👍"
    garbled = _to_meta_mojibake(clean_cjk)
    assert garbled != clean_cjk
    assert decode_meta_mojibake(garbled) == clean_cjk
    # Idempotent on already-clean UTF-8
    assert decode_meta_mojibake(clean_cjk) == clean_cjk
    # Mixed clean Unicode + mojibake segment
    mixed = "正常中文 " + _to_meta_mojibake("混合修復测试")
    assert decode_meta_mojibake(mixed) == "正常中文 混合修復测试"


def test_liked_ssr_parsing_and_relay_operation_cdn_discovery(fixtures_dir: Path) -> None:
    html = (fixtures_dir / "liked_ssr_sample.html").read_text(encoding="utf-8")
    groups, pinfo = extract_liked_media_from_html(html)
    assert len(groups) == 2
    assert groups[0].items[0].code == "SYNTH_LIKED_01"
    assert groups[0].items[0].author.username == "dave_eng"
    assert pinfo["has_next_page"] is True
    assert pinfo["end_cursor"] == "LIKED_CURSOR_PAGE_2"

    class _FakeResp(io.BytesIO):
        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *args: object) -> None:
            pass

    fake_bundle = (
        b'__d("BarcelonaLikedPageRefetchableQuery_threadsRelayOperation",[],'
        b'(function(t,n,r,o,a,i){a.exports="29803001829380024"}),null);'
    )
    with mock.patch("threads_cli.graphql.urllib.request.urlopen", return_value=_FakeResp(fake_bundle)):
        fname, qid, bvars = discover_liked_pagination_query(html)
    assert fname == "BarcelonaLikedPageRefetchableQuery"
    assert qid == "29803001829380024"
    assert bvars["__relay_internal__pv__BarcelonaIsLoggedInrelayprovider"] is True


def test_liked_cli_and_sync_saved_and_liked_watermark(fixtures_dir: Path, tmp_path: Path) -> None:
    sess_file = tmp_path / "session.json"
    sess_file.write_text(
        json.dumps(
            {
                "version": 1,
                "entries": [
                    {"name": "sessionid", "value": "DUMMY_S", "domain": ".threads.com"},
                    {"name": "csrftoken", "value": "DUMMY_C", "domain": ".threads.com"},
                ],
            }
        ),
        encoding="utf-8",
    )
    liked_html = (fixtures_dir / "liked_ssr_sample.html").read_text(encoding="utf-8")
    client = ThreadsClient(session_path=sess_file)

    with (
        mock.patch.object(client, "_auth_get_html", return_value=(liked_html, "https://www.threads.com/liked")),
        mock.patch.object(client, "_auth_graphql_post") as mock_gql,
    ):
        res = client.fetch_liked(limit=0, pages=3, stop_codes={"SYNTH_LIKED_02"})
    assert res.early_stopped is True
    assert [g.items[0].code for g in res.groups] == ["SYNTH_LIKED_01"]
    mock_gql.assert_not_called()

    runner = CliRunner()
    with mock.patch("threads_cli.commands.saved.ThreadsClient.fetch_liked", return_value=res):
        r_liked = runner.invoke(cli, ["liked", "--limit", "5", "--json"])
    assert r_liked.exit_code == 0, r_liked.output
    payload = json.loads(r_liked.output)
    assert payload["ok"] is True
    assert payload["data"][0]["code"] == "SYNTH_LIKED_01"


def test_meta_export_zip_import_merge_skip_dms_and_idempotency(tmp_path: Path) -> None:
    zip_path = tmp_path / "synthetic-meta-export.zip"
    saved_caption = "收藏并点赞的互补测试帖：端侧 Agent 工程实践"
    only_saved_caption = "仅收藏帖：SQLite FTS5 三元组离线秒搜"
    self_post_text = "我自己发的一条测试动态"
    dm_secret_text = "PRIVATE_DM_MUST_NEVER_BE_IMPORTED_999"

    saved_json = [
        {
            "timestamp": 1765100000,
            "media": [],
            "label_values": [
                {"label": "URL", "value": "https://www.threads.com/t/SHARED_CODE_01", "href": "https://www.threads.com/t/SHARED_CODE_01"},
                {"label": "Caption", "value": _to_meta_mojibake(saved_caption)},
                {"label": "Title", "value": ""},
                {"title": "Owner", "dict": []},
            ],
        },
        {
            "timestamp": 1765090000,
            "media": [],
            "label_values": [
                {"label": "URL", "value": "https://www.threads.com/t/ONLY_SAVED_02", "href": "https://www.threads.com/t/ONLY_SAVED_02"},
                {"label": "Caption", "value": _to_meta_mojibake(only_saved_caption)},
            ],
        },
    ]
    liked_json = {
        "text_post_app_media_likes": [
            {
                "title": "shared_author",
                "string_list_data": [
                    {
                        "href": "https://www.threads.com/@shared_author/post/SHARED_CODE_01",
                        "value": _to_meta_mojibake("👍"),
                        "timestamp": 1765100500,
                    }
                ],
            },
            {
                "title": "only_liked_author",
                "string_list_data": [
                    {
                        "href": "https://www.threads.com/@only_liked_author/post/ONLY_LIKED_03",
                        "value": _to_meta_mojibake("👍"),
                        "timestamp": 1765080000,
                    }
                ],
            },
        ]
    }
    self_threads_json = {
        "text_post_app_text_posts": [
            {
                "media": [
                    {
                        "uri": "",
                        "creation_timestamp": 1765070000,
                        "title": _to_meta_mojibake(self_post_text),
                        "text_app_post": {"reply_control": "everyone", "is_reply": False},
                    }
                ]
            }
        ]
    }
    private_dm_json = {
        "messages": [{"sender_name": "friend", "content": _to_meta_mojibake(dm_secret_text)}]
    }

    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("threads/saved_threads.json", json.dumps(saved_json))
        zf.writestr("threads/liked_threads.json", json.dumps(liked_json))
        zf.writestr("threads/threads_and_replies.json", json.dumps(self_threads_json))
        zf.writestr("messages/inbox/chat_1/message_1.json", json.dumps(private_dm_json))
        zf.writestr("threads/followers.json", json.dumps({"text_post_app_followers": []}))

    runner = CliRunner()
    db_path = tmp_path / "export-test.db"

    # First import via CLI
    r1 = runner.invoke(cli, ["import-export", str(zip_path), "--db", str(db_path), "--json"])
    assert r1.exit_code == 0, r1.output
    env1 = json.loads(r1.output)
    assert env1["ok"] is True
    assert env1["data"]["imported"]["saved"]["added"] == 2
    assert env1["data"]["imported"]["liked"]["added"] == 2
    assert env1["data"]["imported"]["threads"]["added"] == 1
    assert env1["data"]["totalPosts"] == 4  # SHARED_CODE_01 merged across saved + liked!

    with ArchiveStore(db_path) as store:
        # 1. Complementary merge: saved Caption + liked author + canonical /@handle/post/ URL + both scopes
        merged = store.search("互补测试帖", scope="all")
        assert len(merged) == 1
        assert merged[0]["code"] == "SHARED_CODE_01"
        assert merged[0]["username"] == "shared_author"
        assert merged[0]["url"] == "https://www.threads.com/@shared_author/post/SHARED_CODE_01"
        assert merged[0]["text"] == saved_caption
        assert merged[0]["scopes"] == ["liked", "saved"]

        # 2. Liked-only post must NOT store "👍" as text
        liked_only = store.search("", scope="liked", author="only_liked_author")
        assert len(liked_only) == 1
        assert liked_only[0]["text"] == ""
        assert store.search("👍", scope="all") == []

        # 3. Private DM must NEVER be imported
        assert store.search(dm_secret_text, scope="all") == []

        # 4. Self thread decoded and indexed
        self_hits = store.search("测试动态", scope="threads")
        assert len(self_hits) == 1
        assert self_hits[0]["text"] == self_post_text

    # Second import must be 100% idempotent (0 new additions, totalPosts still 4)
    with ArchiveStore(db_path) as store:
        rep2 = import_meta_export(zip_path, store)
    assert rep2.per_scope["saved"]["added"] == 0
    assert rep2.per_scope["liked"]["added"] == 0
    assert rep2.per_scope["threads"]["added"] == 0
    assert rep2.total_posts_in_db == 4
