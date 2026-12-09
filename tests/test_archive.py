"""Tests for local SQLite + FTS5 (trigram) archive, incremental sync watermark, and config.yaml output passthrough."""

from __future__ import annotations

import json
import os
import stat
from pathlib import Path
from unittest import mock

import pytest
import yaml
from click.testing import CliRunner

from threads_cli.archive import ArchiveStore
from threads_cli.cli import cli
from threads_cli.client import ThreadsClient
from threads_cli.config import get_archive_db_path, get_config_file_path
from threads_cli.exceptions import InvalidInputError
from threads_cli.models import Author, Media, Metrics, Post, ThreadGroup


def _make_group(
    code: str,
    username: str,
    text: str,
    *,
    timestamp: str = "2026-12-08 10:00 UTC",
    likes: int = 10,
) -> ThreadGroup:
    return ThreadGroup(
        items=[
            Post(
                code=code,
                pk=f"pk_{code}",
                author=Author(username=username, full_name=username.title()),
                text=text,
                timestamp=timestamp,
                url=f"https://www.threads.com/@{username}/post/{code}",
                metrics=Metrics(likes=likes, replies=1, reposts=0, quotes=0),
                media=[Media(url=f"https://cdn.example.invalid/{code}.jpg", kind="image")],
            )
        ]
    )


@pytest.mark.skipif(os.name != "posix", reason="POSIX permissions only")
def test_archive_db_permissions_and_symlink_defense(tmp_path: Path) -> None:
    db_path = tmp_path / "secure-data" / "archive.db"
    with ArchiveStore(db_path) as store:
        store.upsert_groups([_make_group("C1", "alice", "Hello archive")], scope="saved")
        stats = store.stats()
    assert stats["permissionOk"] is True
    assert stat.S_IMODE(db_path.parent.stat().st_mode) == 0o700
    assert stat.S_IMODE(db_path.stat().st_mode) == 0o600

    decoy = tmp_path / "decoy.db"
    decoy.write_text("keep", encoding="utf-8")
    link = tmp_path / "linked.db"
    link.symlink_to(decoy)
    with pytest.raises(InvalidInputError, match="symbolic link"):
        ArchiveStore(link)


def test_archive_dedup_multiscope_and_fts5_cjk_english_short_queries(tmp_path: Path) -> None:
    db_path = tmp_path / "archive.db"
    g1 = _make_group("POST_A", "alice_dev", "AI Agent 端侧工程与产品经理面试实录", likes=50)
    g2 = _make_group("POST_B", "bob_tw", "AI 產品經理轉職觀察與實習心得", likes=120)
    g3 = _make_group("POST_C", "carol_sys", "SQLite trigram indexing makes offline search instant", likes=30)

    with ArchiveStore(db_path) as store:
        added_s, upd_s = store.upsert_groups([g1, g2], scope="saved", source="live")
        assert (added_s, upd_s) == (2, 0)

        # Same post POST_A also liked (deduped in posts, added to liked scope)
        added_l, upd_l = store.upsert_groups([g1, g3], scope="liked", source="live")
        assert (added_l, upd_l) == (2, 0)

        stats = store.stats()
        assert stats["totalPosts"] == 3
        assert stats["scopes"] == {"liked": 2, "saved": 2}

        # >= 3-char CJK trigram FTS5 search
        r_cjk = store.search("产品经理", scope="all")
        assert [x["code"] for x in r_cjk] == ["POST_A"]
        assert r_cjk[0]["scopes"] == ["liked", "saved"]

        # Simplified -> Traditional fallback when exact query misses
        r_trad = store.search("转职观察", scope="saved")
        assert [x["code"] for x in r_trad] == ["POST_B"]

        # Short < 3-char English & CJK queries (hybrid LIKE path)
        r_short_en = store.search("AI", scope="all")
        assert {x["code"] for x in r_short_en} == {"POST_A", "POST_B"}

        r_short_cjk = store.search("面试", scope="saved")
        assert [x["code"] for x in r_short_cjk] == ["POST_A"]

        # English FTS5 substring + scope + author filters
        r_en = store.search("trigram offline", scope="liked", author="@carol_sys")
        assert [x["code"] for x in r_en] == ["POST_C"]
        assert store.search("trigram", scope="saved") == []


def test_fetch_saved_watermark_early_stop_skips_page2_graphql(fixtures_dir: Path, tmp_path: Path) -> None:
    """When stop_codes contains an item already on SSR page 1, page 2 GraphQL must NOT be called."""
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
    html = (fixtures_dir / "saved_ssr_sample.html").read_text(encoding="utf-8")
    client = ThreadsClient(session_path=sess_file)

    with (
        mock.patch.object(client, "_auth_get_html", return_value=(html, "https://www.threads.com/saved")),
        mock.patch.object(client, "_auth_graphql_post") as mock_gql,
    ):
        res = client.fetch_saved(limit=0, pages=3, stop_codes={"SYNTH_SAVED_02"})

    assert res.early_stopped is True
    assert [g.items[0].code for g in res.groups] == ["SYNTH_SAVED_01"]
    mock_gql.assert_not_called()


def test_cli_sync_find_archive_stats_and_config_output_passthrough(fixtures_dir: Path, tmp_path: Path) -> None:
    runner = CliRunner()
    # 1. Configure config.yaml display.output = json (tests #21 polish item ②)
    cfg_file = get_config_file_path()
    cfg_file.parent.mkdir(parents=True, exist_ok=True)
    cfg_file.write_text("display:\n  output: json\n", encoding="utf-8")

    # Seed archive via mocked sync
    html = (fixtures_dir / "saved_ssr_sample.html").read_text(encoding="utf-8")
    from threads_cli.parser import extract_saved_media_from_html

    groups, _ = extract_saved_media_from_html(html)
    from threads_cli.models import PageResult

    with mock.patch(
        "threads_cli.commands.archive_cmd.ThreadsClient.fetch_saved",
        return_value=PageResult(groups=groups, early_stopped=False),
    ):
        # No --json flag passed: config.yaml display.output=json should emit JSON envelope!
        r_sync = runner.invoke(cli, ["sync", "--scope", "saved"])
    assert r_sync.exit_code == 0, r_sync.output
    sync_env = json.loads(r_sync.output)
    assert sync_env["ok"] is True
    assert sync_env["data"]["synced"]["saved"]["added"] == 2
    assert get_archive_db_path().is_file()

    # 2. Offline `find` (0 network requests)
    r_find = runner.invoke(cli, ["find", "synthetic", "--scope", "saved", "-c", "--yaml"])
    assert r_find.exit_code == 0, r_find.output
    find_env = yaml.safe_load(r_find.output)
    assert find_env["ok"] is True
    assert find_env["data"][0]["code"] == "SYNTH_SAVED_01"
    assert find_env["data"][0]["scopes"] == ["saved"]

    # 3. `archive stats`
    r_stats = runner.invoke(cli, ["archive", "stats", "--json"])
    assert r_stats.exit_code == 0, r_stats.output
    stats_env = json.loads(r_stats.output)
    assert stats_env["ok"] is True
    assert stats_env["data"]["totalPosts"] == 2
    assert stats_env["data"]["watermarks"]["saved"]["latestCode"] == "SYNTH_SAVED_01"
