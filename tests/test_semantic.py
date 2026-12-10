"""Offline mock tests for Stage 2 embedding vector cache, `tag`, and `find --semantic --rerank`."""

from __future__ import annotations

import json
import math
import shutil
import sqlite3
import subprocess
from pathlib import Path
from typing import Any
from unittest import mock

import pytest
from click.testing import CliRunner

from threads_cli.archive import ArchiveStore
from threads_cli.cli import cli
from threads_cli.exceptions import (
    AuthenticationError,
    InvalidInputError,
    NetworkError,
    RateLimitError,
    SchemaChangedError,
)
from threads_cli.models import Author, Metrics, Post, ThreadGroup
from threads_cli.semantic import (
    DEFAULT_CATEGORIES,
    CategoryPrototype,
    EmbeddingClient,
    HttpResponse,
    RerankClient,
    classify_posts_by_embedding,
    compute_text_hash,
    cosine_similarity,
    ensure_post_embeddings,
    load_categories_file,
    pack_vector_f32,
    redact_secrets,
    semantic_search_posts,
    unpack_vector_f32,
)


def _make_group(code: str, username: str, text: str, *, timestamp: str = "2026-12-09 10:00 UTC") -> ThreadGroup:
    return ThreadGroup(
        items=[
            Post(
                code=code,
                pk=f"pk_{code}",
                author=Author(username=username, full_name=username.title()),
                text=text,
                timestamp=timestamp,
                url=f"https://www.threads.com/@{username}/post/{code}",
                metrics=Metrics(likes=5, replies=1, reposts=0, quotes=0),
                media=[],
            )
        ]
    )


def _seed_archive(db_path: Path, items: list[tuple[str, str, str, str]]) -> None:
    """Seed archive with ``(code, username, text, scope)`` tuples."""
    by_scope: dict[str, list[ThreadGroup]] = {}
    for code, user, text, scope in items:
        by_scope.setdefault(scope, []).append(_make_group(code, user, text))
    with ArchiveStore(db_path) as store:
        for scope, groups in by_scope.items():
            store.upsert_groups(groups, scope=scope, source="live")


def _vec_for_topic(text: str) -> list[float]:
    """Deterministic 6D semantic basis: [tech, career, kpop, meme, other_proto, untagged_noise]."""
    t = text.lower()
    if any(k in t for k in ("无聊路过", "路过一家小店")):
        # Orthogonal to every category prototype -> cos == 0.0 -> stays untagged
        return [0.0, 0.0, 0.0, 0.0, 0.0, 1.0]
    if any(k in t for k in ("人工智能", "大模型", "编程", "开源", "python", "sqlite", "科技", "代码", "agent")):
        return [0.98, 0.12, 0.05, 0.05, 0.0, 0.0]
    if any(k in t for k in ("职场", "面试", "秋招", "简历", "薪资", "求职", "实习")):
        return [0.10, 0.98, 0.05, 0.05, 0.0, 0.0]
    if any(k in t for k in ("韩娱", "追星", "爱豆", "直拍", "演唱会", "小卡", "aespa")):
        return [0.05, 0.05, 0.99, 0.05, 0.0, 0.0]
    if any(k in t for k in ("搞笑", "段子", "反讽", "热梗", "地狱笑话", "糗事")):
        return [0.05, 0.05, 0.08, 0.99, 0.0, 0.0]
    if "ambiguous" in t or "混合" in t:
        # Roughly equidistant between tech and career -> small margin (~0.04)
        return [0.73, 0.68, 0.05, 0.05, 0.0, 0.0]
    return [0.0, 0.0, 0.0, 0.0, 1.0, 0.0]


# ---------------------------------------------------------------------------
# 1. Pure stdlib float32 vector pack/unpack & cosine math
# ---------------------------------------------------------------------------


def test_vector_pack_unpack_and_cosine_stdlib() -> None:
    raw = [3.0, 4.0, 0.0, 0.0]
    blob = pack_vector_f32(raw, normalize=True)
    assert len(blob) == 16  # 4 x float32
    unpacked = unpack_vector_f32(blob, expected_dim=4)
    assert len(unpacked) == 4
    assert math.isclose(unpacked[0], 0.6, rel_tol=1e-5)
    assert math.isclose(unpacked[1], 0.8, rel_tol=1e-5)

    assert math.isclose(cosine_similarity(unpacked, [0.6, 0.8, 0.0, 0.0]), 1.0, abs_tol=1e-5)
    assert math.isclose(cosine_similarity(unpacked, [-0.6, -0.8, 0.0, 0.0]), -1.0, abs_tol=1e-5)
    assert math.isclose(cosine_similarity([1.0, 0.0], [0.0, 1.0]), 0.0, abs_tol=1e-6)
    assert cosine_similarity([0.0, 0.0], [1.0, 0.0]) == 0.0
    assert cosine_similarity([1.0, 0.0], [1.0, 0.0, 0.0]) == 0.0

    with pytest.raises(SchemaChangedError):
        pack_vector_f32([1.0, float("nan")])
    with pytest.raises(SchemaChangedError):
        unpack_vector_f32(b"123")
    with pytest.raises(SchemaChangedError):
        unpack_vector_f32(blob, expected_dim=8)


def test_default_categories_cover_14_native_prototypes() -> None:
    ids = [c.id for c in DEFAULT_CATEGORIES]
    assert len(ids) == 14
    assert len(set(ids)) == 14
    assert {"kpop", "romance", "campus", "meme"} <= set(ids)


# ---------------------------------------------------------------------------
# 2. SQLite post_embeddings schema, incremental cache & invalidation
# ---------------------------------------------------------------------------


def test_sqlite_post_embeddings_incremental_cache_and_invalidation(tmp_path: Path) -> None:
    db_path = tmp_path / "archive.db"
    _seed_archive(
        db_path,
        [
            ("P_TECH", "dev1", "用 Python 和 SQLite 写本地向量缓存", "saved"),
            ("P_CAREER", "hr1", "秋招大厂面试简历复盘指南", "saved"),
            ("P_KPOP", "fan1", "aespa 回归直拍舞台安可太强了", "liked"),
            ("P_EMPTY", "img1", "   ", "saved"),
        ],
    )

    # Verify exact SQLite table columns required by Stage 2 spec
    conn = sqlite3.connect(str(db_path))
    cols = [row[1] for row in conn.execute("PRAGMA table_info(post_embeddings)").fetchall()]
    conn.close()
    assert cols == ["code", "model", "text_hash", "dim", "vec_blob", "updated_at"]

    api_batches: list[list[str]] = []

    def fake_gemini(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        texts = [req["content"]["parts"][0]["text"] for req in payload["requests"]]
        api_batches.append(texts)
        return HttpResponse(
            status_code=200,
            text=json.dumps({"embeddings": [{"values": _vec_for_topic(t)} for t in texts]}),
            headers={},
        )

    embedder = EmbeddingClient(provider="gemini", api_key="TEST_KEY", http_post=fake_gemini)

    with ArchiveStore(db_path) as store:
        # Pass 1: embeds 3 text posts, skips 1 empty post
        posts = store.list_posts_in_scope(scope="all")
        res1 = ensure_post_embeddings(store, posts, embedder, batch_size=2)
        assert res1.computed == 3
        assert res1.reused == 0
        assert res1.skipped_empty == 1
        assert len(api_batches) == 2  # batch_size=2 -> 2 batches

        # Pass 2: unchanged archive -> 100% cache hit, 0 API calls
        api_batches.clear()
        res2 = ensure_post_embeddings(store, posts, embedder, batch_size=2)
        assert res2.computed == 0
        assert res2.reused == 3
        assert api_batches == []

        # Pass 3: mutate P_TECH text (text_hash changes) + add P_NEW -> embeds ONLY those 2
        store.upsert_groups(
            [
                _make_group("P_TECH", "dev1", "用 Python 和 SQLite 写本地向量缓存，补充了 float32 细节说明"),
                _make_group("P_NEW", "fun1", "今天这个反讽段子和地狱笑话真的离谱"),
            ],
            scope="saved",
        )
        posts_after = store.list_posts_in_scope(scope="all")
        res3 = ensure_post_embeddings(store, posts_after, embedder, batch_size=10)
        assert res3.reused == 2
        assert res3.computed == 2
        assert len(api_batches) == 1
        assert len(api_batches[0]) == 2

        # Multi-model isolation: second model caches separately without overwriting Gemini cache
        def fake_openai(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
            texts = payload["input"]
            return HttpResponse(
                status_code=200,
                text=json.dumps({"data": [{"index": i, "embedding": _vec_for_topic(t)} for i, t in enumerate(texts)]}),
                headers={},
            )

        bge = EmbeddingClient(
            provider="openai",
            model="BAAI/bge-m3",
            base_url="https://api.siliconflow.cn/v1",
            api_key="SF_KEY",
            http_post=fake_openai,
        )
        res_bge = ensure_post_embeddings(store, posts_after, bge, batch_size=10)
        assert res_bge.computed == 4
        stats = store.stats()
        assert stats["embeddings"]["models/gemini-embedding-2"] == 4
        assert stats["embeddings"]["BAAI/bge-m3"] == 4


def test_batch_checkpointing_persists_completed_batches_before_failure(tmp_path: Path) -> None:
    db_path = tmp_path / "archive.db"
    _seed_archive(
        db_path,
        [
            ("P1", "u1", "开源代码帖子一", "saved"),
            ("P2", "u2", "开源代码帖子二", "saved"),
            ("P3", "u3", "开源代码帖子三", "saved"),
        ],
    )
    calls = {"n": 0}

    def flaky_post(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        calls["n"] += 1
        if calls["n"] == 1:
            texts = [r["content"]["parts"][0]["text"] for r in payload["requests"]]
            return HttpResponse(
                status_code=200,
                text=json.dumps({"embeddings": [{"values": _vec_for_topic(t)} for t in texts]}),
                headers={},
            )
        return HttpResponse(status_code=500, text="temporary outage", headers={})

    embedder = EmbeddingClient(
        provider="gemini",
        api_key="K",
        max_retries=0,
        http_post=flaky_post,
    )
    with ArchiveStore(db_path) as store:
        posts = store.list_posts_in_scope()
        with pytest.raises(NetworkError):
            ensure_post_embeddings(store, posts, embedder, batch_size=2)
        # First batch of 2 posts was already checkpointed!
        cached = store.get_embeddings("models/gemini-embedding-2")
        assert len(cached) == 2


# ---------------------------------------------------------------------------
# 3. Threshold, margin filtering & custom categories-file
# ---------------------------------------------------------------------------


def test_classification_threshold_margin_and_custom_categories_file(tmp_path: Path) -> None:
    db_path = tmp_path / "archive.db"
    _seed_archive(
        db_path,
        [
            ("C_TECH", "u1", "Python SQLite 开源工具", "saved"),
            ("C_AMBIG", "u2", "混合 ambiguous 跨界帖子", "saved"),
            ("C_NOISE", "u3", "今天路过一家小店", "saved"),
        ],
    )
    custom_file = tmp_path / "cats.json"
    custom_file.write_text(
        json.dumps(
            {
                "硬核编程": "人工智能大模型与 Python 开源编程代码",
                "求职面试": "职场秋招面试与简历薪资经验",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    cats = load_categories_file(custom_file)
    assert [c.name for c in cats] == ["硬核编程", "求职面试"]

    def fake_gemini(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        texts = [req["content"]["parts"][0]["text"] for req in payload["requests"]]
        return HttpResponse(
            status_code=200,
            text=json.dumps({"embeddings": [{"values": _vec_for_topic(t)} for t in texts]}),
            headers={},
        )

    embedder = EmbeddingClient(provider="gemini", api_key="K", http_post=fake_gemini)
    with ArchiveStore(db_path) as store:
        # margin=0.0: C_TECH (cos~1.0) and C_AMBIG (cos~0.80, margin~0.04) both pass threshold=0.62; C_NOISE fails
        r_loose = classify_posts_by_embedding(
            store, embedder, threshold=0.62, margin=0.0, categories=cats
        )
        assert r_loose.threads_memory_tags == {"硬核编程": ["C_TECH", "C_AMBIG"]}
        assert r_loose.tagged_posts == 2
        assert r_loose.untagged_posts == 1

        # margin=0.10: C_AMBIG filtered out because top1-top2 < 0.10, while C_TECH stays!
        r_strict = classify_posts_by_embedding(
            store, embedder, threshold=0.62, margin=0.10, categories=cats
        )
        assert r_strict.threads_memory_tags == {"硬核编程": ["C_TECH"]}
        assert r_strict.embeddings_reused == 3
        assert r_strict.embeddings_computed == 0

    # List-of-objects categories file also works
    list_file = tmp_path / "cats_list.json"
    list_file.write_text(
        json.dumps([{"id": "k1", "name": "自定一", "description": "开源代码"}]),
        encoding="utf-8",
    )
    assert [c.id for c in load_categories_file(list_file)] == ["k1"]

    # Missing file -> InvalidInputError
    with pytest.raises(InvalidInputError):
        load_categories_file(tmp_path / "missing.json")


# ---------------------------------------------------------------------------
# 4. Cross-end compatibility with web/parser.js parseAiTagPack() + CLI tag
# ---------------------------------------------------------------------------


def test_cli_tag_out_file_and_json_pass_web_parse_ai_tag_pack(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = tmp_path / "archive.db"
    _seed_archive(
        db_path,
        [
            ("WEB_CODE_1", "alice", "开源 AI Agent 代码与 Python SQLite 实践", "saved"),
            ("WEB_CODE_2", "bob", "秋招实习简历与大厂面试薪资分享", "saved"),
            ("WEB_CODE_3", "carol", "aespa 回归直拍演唱会小卡", "liked"),
            ("WEB_CODE_4", "dave", "无聊路过", "saved"),
        ],
    )
    monkeypatch.setenv("GEMINI_API_KEY", "DUMMY_TEST_GEMINI_KEY")

    def fake_post(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        assert "DUMMY_TEST_GEMINI_KEY" not in url
        assert headers.get("x-goog-api-key") == "DUMMY_TEST_GEMINI_KEY"
        texts = [req["content"]["parts"][0]["text"] for req in payload["requests"]]
        return HttpResponse(
            status_code=200,
            text=json.dumps({"embeddings": [{"values": _vec_for_topic(t)} for t in texts]}),
            headers={},
        )

    out_pack = tmp_path / "threads_memory_tags.json"
    runner = CliRunner()

    # 1. --dry-run makes 0 API calls and writes 0 files
    with mock.patch("threads_cli.semantic._default_http_post", side_effect=AssertionError("dry-run must not call API")):
        r_dry = runner.invoke(
            cli,
            ["tag", "--db", str(db_path), "--scope", "all", "--out", str(out_pack), "--dry-run", "--json"],
        )
    assert r_dry.exit_code == 0, r_dry.output
    dry_env = json.loads(r_dry.output)
    assert dry_env["ok"] is True
    assert dry_env["data"]["dryRun"] is True
    assert dry_env["data"]["embeddingsNeeded"] == 4
    assert not out_pack.exists()

    # 2. Real tag run writes pure {"threads_memory_tags": {...}} to --out AND SCHEMA.md JSON to stdout
    with mock.patch("threads_cli.semantic._default_http_post", side_effect=fake_post):
        r_tag = runner.invoke(
            cli,
            ["tag", "--db", str(db_path), "--scope", "all", "--threshold", "0.62", "--out", str(out_pack), "--json"],
        )
    assert r_tag.exit_code == 0, r_tag.output
    tag_env = json.loads(r_tag.output)
    assert tag_env["ok"] is True
    assert tag_env["schema_version"] == "1"
    assert tag_env["data"]["taggedPosts"] == 3
    assert tag_env["data"]["untaggedPosts"] == 1
    assert out_pack.is_file()

    raw_pack_text = out_pack.read_text(encoding="utf-8")
    raw_pack_obj = json.loads(raw_pack_text)
    assert list(raw_pack_obj.keys()) == ["threads_memory_tags"]
    assert raw_pack_obj["threads_memory_tags"]["科技AI"] == ["WEB_CODE_1"]
    assert raw_pack_obj["threads_memory_tags"]["职场学习"] == ["WEB_CODE_2"]
    assert raw_pack_obj["threads_memory_tags"]["追星韩娱"] == ["WEB_CODE_3"]

    # 3. Real Node.js cross-verification against web/parser.js parseAiTagPack()
    node_bin = shutil.which("node")
    assert node_bin is not None, "node is required to cross-verify web/parser.js parseAiTagPack()"
    parser_js = Path(__file__).resolve().parent.parent / "web" / "parser.js"
    node_script = (
        "const fs = require('node:fs');"
        "const parser = require(process.argv[1]);"
        "const packText = fs.readFileSync(process.argv[2], 'utf8');"
        "const envData = JSON.parse(process.argv[3]);"
        "const rFile = parser.parseAiTagPack(packText);"
        "const rData = parser.parseAiTagPack(envData);"
        "console.log(JSON.stringify({ rFile, rData }));"
    )
    proc = subprocess.run(
        [node_bin, "-e", node_script, str(parser_js), str(out_pack), json.dumps(tag_env["data"], ensure_ascii=False)],
        check=True,
        capture_output=True,
        text=True,
    )
    verified = json.loads(proc.stdout)
    assert verified["rFile"]["ok"] is True
    assert verified["rFile"]["totalCodes"] == 3
    assert {c["name"]: c["codes"] for c in verified["rFile"]["collections"]} == {
        "科技AI": ["WEB_CODE_1"],
        "职场学习": ["WEB_CODE_2"],
        "追星韩娱": ["WEB_CODE_3"],
    }
    assert verified["rData"]["ok"] is True
    assert verified["rData"]["totalCodes"] == 3


# ---------------------------------------------------------------------------
# 5. Gemini 429 retry/backoff, OpenAI-compat, Ollama loopback & redirect guard
# ---------------------------------------------------------------------------


def test_gemini_429_retry_backoff_and_daily_cap_fail_fast() -> None:
    attempts: list[dict[str, Any]] = []
    sleeps: list[float] = []

    def transient_429(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        attempts.append({"url": url, "headers": headers, "payload": payload})
        if len(attempts) == 1:
            return HttpResponse(
                status_code=429,
                text='{"error":{"details":[{"retryDelay":"12s","violations":[{"quotaId":"EmbedContentPerMinute"}]}]}}',
                headers={},
            )
        if len(attempts) == 2:
            return HttpResponse(
                status_code=429,
                text="rate limit exceeded",
                headers={"retry-after": "5"},
            )
        return HttpResponse(
            status_code=200,
            text=json.dumps({"embeddings": [{"values": [1.0, 0.0, 0.0]}]}),
            headers={},
        )

    client = EmbeddingClient(
        provider="gemini",
        api_key="GKEY_1",
        max_retries=3,
        http_post=transient_429,
        sleep_fn=sleeps.append,
    )
    vecs = client.embed_texts(["hello"], task_type="RETRIEVAL_QUERY")
    assert len(vecs) == 1
    assert len(attempts) == 3
    assert attempts[0]["url"].endswith("/models/gemini-embedding-2:batchEmbedContents")
    assert attempts[0]["payload"]["requests"][0]["taskType"] == "RETRIEVAL_QUERY"
    assert attempts[0]["payload"]["requests"][0]["outputDimensionality"] == 768
    assert sleeps == [13.0, 6.0]

    # Daily quota exhausted -> fails immediately with 0 sleeps
    daily_sleeps: list[float] = []

    def daily_429(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        return HttpResponse(
            status_code=429,
            text='{"error":{"details":[{"violations":[{"quotaId":"EmbedContentRequestsPerDayPerUser"}]}]}}',
            headers={},
        )

    daily_client = EmbeddingClient(
        provider="gemini",
        api_key="GKEY_1",
        max_retries=5,
        http_post=daily_429,
        sleep_fn=daily_sleeps.append,
    )
    with pytest.raises(RateLimitError, match="daily quota"):
        daily_client.embed_texts(["hello"])
    assert daily_sleeps == []


def test_openai_compatible_out_of_order_ollama_no_key_and_redirect_blocked() -> None:
    seen: list[tuple[str, dict[str, str], dict[str, Any]]] = []

    def fake_oai(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        seen.append((url, headers, payload))
        # Intentionally return index 1 before index 0 to test deterministic index sorting
        return HttpResponse(
            status_code=200,
            text=json.dumps(
                {
                    "data": [
                        {"index": 1, "embedding": [0.0, 1.0]},
                        {"index": 0, "embedding": [1.0, 0.0]},
                    ]
                }
            ),
            headers={},
        )

    sf = EmbeddingClient(
        provider="openai",
        model="BAAI/bge-m3",
        base_url="https://api.siliconflow.cn/v1",
        api_key="SF_TOKEN",
        http_post=fake_oai,
    )
    vecs = sf.embed_texts(["first", "second"])
    assert seen[0][0] == "https://api.siliconflow.cn/v1/embeddings"
    assert seen[0][1]["Authorization"] == "Bearer SF_TOKEN"
    assert seen[0][2] == {"model": "BAAI/bge-m3", "input": ["first", "second"]}
    assert math.isclose(vecs[0][0], 1.0) and math.isclose(vecs[1][1], 1.0)

    # Local Ollama loopback requires NO API key
    ollama = EmbeddingClient(
        provider="openai",
        model="nomic-embed-text",
        base_url="http://127.0.0.1:11434/v1",
        http_post=fake_oai,
    )
    vecs_ol = ollama.embed_texts(["a", "b"])
    assert len(vecs_ol) == 2
    assert "Authorization" not in seen[1][1]

    # Remote OpenAI endpoint without API key -> AuthenticationError
    no_key_oai = EmbeddingClient(provider="openai", base_url="https://api.openai.com/v1")
    with pytest.raises(AuthenticationError):
        no_key_oai.embed_texts(["hi"])

    # Redirect (302) must fail closed to prevent credential leakage
    def redirect_post(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        return HttpResponse(status_code=302, text="", headers={"location": "https://evil.example/"})

    redir_client = EmbeddingClient(provider="openai", api_key="SECRET", http_post=redirect_post)
    with pytest.raises(NetworkError, match="redirects are blocked"):
        redir_client.embed_texts(["hi"])


# ---------------------------------------------------------------------------
# 6. Two-stage `find <query> --semantic` + `--rerank`
# ---------------------------------------------------------------------------


def test_cli_find_semantic_and_rerank_two_stage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = tmp_path / "archive.db"
    _seed_archive(
        db_path,
        [
            ("S_TECH", "dev", "Python 开源 SQLite 本地检索引擎", "saved"),
            ("S_CAREER", "hr", "秋招简历和求职面试技巧汇总", "saved"),
            ("S_KPOP", "fan", "aespa 新专小卡与演唱会直拍", "saved"),
            ("S_MEME", "fun", "冷面反讽段子与地狱笑话合集", "liked"),
        ],
    )
    monkeypatch.setenv("OPENAI_API_KEY", "TEST_OAI_KEY")
    monkeypatch.setenv("RERANK_API_KEY", "TEST_RR_KEY")

    embed_calls: list[list[str]] = []
    rerank_calls: list[tuple[str, dict[str, Any]]] = []

    def fake_http(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        if url.endswith("/embeddings"):
            texts = payload["input"]
            embed_calls.append(texts)
            return HttpResponse(
                status_code=200,
                text=json.dumps({"data": [{"index": i, "embedding": _vec_for_topic(t)} for i, t in enumerate(texts)]}),
                headers={},
            )
        if url.endswith("/rerank"):
            rerank_calls.append((url, payload))
            # Deliberately boost document index 1 above index 0 to verify stage-2 rerank order!
            return HttpResponse(
                status_code=200,
                text=json.dumps(
                    {
                        "results": [
                            {"index": 1, "relevance_score": 0.9625},
                            {"index": 0, "relevance_score": 0.7150},
                        ]
                    }
                ),
                headers={},
            )
        raise AssertionError(f"Unexpected URL: {url}")

    runner = CliRunner()

    # Guardrail: --rerank without --semantic -> exit 2
    r_bad = runner.invoke(cli, ["find", "面试", "--rerank", "--json"])
    assert r_bad.exit_code == 2
    assert json.loads(r_bad.output)["error"]["code"] == "invalid_input"

    # Guardrail: --semantic with empty query -> exit 2
    r_empty = runner.invoke(cli, ["find", "--semantic", "--json"])
    assert r_empty.exit_code == 2
    assert json.loads(r_empty.output)["error"]["code"] == "invalid_input"

    with mock.patch("threads_cli.semantic._default_http_post", side_effect=fake_http):
        # Stage 1 only: cosine search in scope=saved
        r_sem = runner.invoke(
            cli,
            [
                "find",
                "大模型编程代码",
                "--scope",
                "saved",
                "--semantic",
                "--top-k",
                "2",
                "--provider",
                "openai",
                "--model",
                "BAAI/bge-m3",
                "--base-url",
                "https://api.siliconflow.cn/v1",
                "--db",
                str(db_path),
                "--json",
            ],
        )
        assert r_sem.exit_code == 0, r_sem.output
        sem_env = json.loads(r_sem.output)
        assert sem_env["ok"] is True
        assert [x["code"] for x in sem_env["data"]] == ["S_TECH", "S_CAREER"]
        assert sem_env["data"][0]["semanticScore"] > sem_env["data"][1]["semanticScore"]
        assert "rerankScore" not in sem_env["data"][0]
        assert len(embed_calls) == 2  # 1 batch for 3 saved posts + 1 for query

        # Stage 2: --semantic --rerank reuses ALL 3 cached post embeddings (embeds ONLY query!)
        embed_calls.clear()
        r_rr = runner.invoke(
            cli,
            [
                "find",
                "大模型编程代码",
                "--scope",
                "saved",
                "--semantic",
                "--rerank",
                "--top-k",
                "2",
                "--rerank-candidates",
                "3",
                "--provider",
                "openai",
                "--model",
                "BAAI/bge-m3",
                "--base-url",
                "https://api.siliconflow.cn/v1",
                "--rerank-url",
                "https://api.siliconflow.cn/v1",
                "--rerank-model",
                "BAAI/bge-reranker-v2-m3",
                "--db",
                str(db_path),
                "-c",
                "--json",
            ],
        )
        assert r_rr.exit_code == 0, r_rr.output
        rr_env = json.loads(r_rr.output)
        assert rr_env["ok"] is True
        # Post vectors reused -> only the 1 query was embedded!
        assert embed_calls == [["大模型编程代码"]]
        assert len(rerank_calls) == 1
        assert rerank_calls[0][0] == "https://api.siliconflow.cn/v1/rerank"
        assert rerank_calls[0][1]["model"] == "BAAI/bge-reranker-v2-m3"
        assert len(rerank_calls[0][1]["documents"]) == 3
        # Reranker promoted S_CAREER (coarse idx 1) above S_TECH (coarse idx 0)
        assert [x["code"] for x in rr_env["data"]] == ["S_CAREER", "S_TECH"]
        assert rr_env["data"][0]["rerankScore"] == 0.9625
        assert "semanticScore" in rr_env["data"][0]


# ---------------------------------------------------------------------------
# 7. Zero API key leakage across errors, CLI stdout/stderr, files & SQLite
# ---------------------------------------------------------------------------


def test_zero_api_key_leakage_across_errors_and_cli_outputs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    sec_gem = "CANARY_GEMINI_SECRET_999111_NEVER_LEAK"
    sec_oai = "CANARY_OPENAI_SECRET_888222_NEVER_LEAK"
    sec_rr = "CANARY_RERANK_SECRET_777333_NEVER_LEAK"

    # Unit-level redaction check
    scrubbed = redact_secrets(
        f"Authorization: Bearer {sec_oai} url=https://x/?key={sec_gem} raw={sec_rr}",
        (sec_gem, sec_oai, sec_rr),
    )
    for sec in (sec_gem, sec_oai, sec_rr):
        assert sec not in scrubbed

    db_path = tmp_path / "archive.db"
    _seed_archive(db_path, [("L1", "alice", "Python 开源本地搜索", "saved")])

    monkeypatch.setenv("GEMINI_API_KEY", sec_gem)
    monkeypatch.setenv("OPENAI_API_KEY", sec_oai)
    monkeypatch.setenv("RERANK_API_KEY", sec_rr)

    def hostile_echo_error(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        # Hostile server echoes back raw auth headers in 401/429 error body
        leaked_hdrs = " ".join(f"{k}={v}" for k, v in headers.items())
        return HttpResponse(status_code=401, text=f"bad credentials: {leaked_hdrs}", headers={})

    runner = CliRunner()
    with mock.patch("threads_cli.semantic._default_http_post", side_effect=hostile_echo_error):
        r1 = runner.invoke(cli, ["tag", "--db", str(db_path), "--provider", "gemini", "--json"])
        assert r1.exit_code == 3
        assert sec_gem not in r1.output

        r2 = runner.invoke(cli, ["find", "python", "--db", str(db_path), "--semantic", "--provider", "openai", "--json"])
        assert r2.exit_code == 3
        assert sec_oai not in r2.output

    # Rerank hostile exception echoing --rerank-key
    def embed_ok_rerank_explodes(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        if url.endswith("/embeddings"):
            texts = payload["input"]
            return HttpResponse(
                status_code=200,
                text=json.dumps({"data": [{"index": i, "embedding": [1.0, 0.0]} for i in range(len(texts))]}),
                headers={},
            )
        raise RuntimeError(f"upstream rejected Bearer {sec_rr} directly")

    with mock.patch("threads_cli.semantic._default_http_post", side_effect=embed_ok_rerank_explodes):
        with mock.patch("threads_cli.semantic.time.sleep", return_value=None):
            r3 = runner.invoke(
                cli,
                [
                    "find",
                    "python",
                    "--db",
                    str(db_path),
                    "--semantic",
                    "--rerank",
                    "--provider",
                    "openai",
                    "--rerank-key",
                    sec_rr,
                    "--json",
                ],
            )
    assert r3.exit_code == 7  # NetworkError
    for sec in (sec_gem, sec_oai, sec_rr):
        assert sec not in r3.output

    # Also verify SQLite DB raw bytes contain zero API keys
    db_bytes = db_path.read_bytes()
    for sec in (sec_gem, sec_oai, sec_rr):
        assert sec.encode("utf-8") not in db_bytes


def test_semantic_helpers_direct_api(tmp_path: Path) -> None:
    """Smoke-check direct Python library API (`semantic_search_posts`, `RerankClient`, `compute_text_hash`)."""
    assert compute_text_hash("  hello ") == compute_text_hash("hello")
    db_path = tmp_path / "archive.db"
    _seed_archive(db_path, [("A1", "u", "开源工具", "saved"), ("A2", "u", "秋招面试", "saved")])

    def fake_embed(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        texts = payload["input"]
        return HttpResponse(
            status_code=200,
            text=json.dumps({"data": [{"index": i, "embedding": _vec_for_topic(t)} for i, t in enumerate(texts)]}),
            headers={},
        )

    def fake_rr(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        return HttpResponse(
            status_code=200,
            text=json.dumps({"results": [{"index": 0, "relevance_score": 0.9}]}),
            headers={},
        )

    emb = EmbeddingClient(provider="ollama", http_post=fake_embed)
    rr = RerankClient(url="http://127.0.0.1:8080/v1", api_key="", http_post=fake_rr)
    with ArchiveStore(db_path) as store:
        rep = semantic_search_posts(store, emb, "开源", top_k=1, reranker=rr)
        assert rep.reranked is True
        assert [r["code"] for r in rep.results] == ["A1"]
        assert isinstance(CategoryPrototype(id="x", name="y", description="z"), CategoryPrototype)


def test_url_validation_symlink_defense_and_rerank_retry(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Unsafe URL schemes and embedded URL credentials must be rejected
    for bad_url in ("file:///etc/passwd", "ftp://example.com/v1", "https://user:pass@example.com/v1"):
        with pytest.raises(InvalidInputError):
            EmbeddingClient(provider="openai", base_url=bad_url, api_key="K")
        with pytest.raises(InvalidInputError):
            RerankClient(url=bad_url, api_key="K")

    # Rerank 429 retry + alternate `data`/`score` response schema
    rr_sleeps: list[float] = []
    rr_calls = {"n": 0}

    def flaky_rr(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        rr_calls["n"] += 1
        if rr_calls["n"] == 1:
            return HttpResponse(status_code=429, text="slow down", headers={"retry-after": "2"})
        return HttpResponse(
            status_code=200,
            text=json.dumps({"data": [{"index": 1, "score": 0.88}, {"index": 0, "score": 0.41}]}),
            headers={},
        )

    rr_client = RerankClient(
        url="https://api.jina.ai/v1/rerank",
        model="jina-reranker-v2-base-multilingual",
        api_key="JINA_K",
        http_post=flaky_rr,
        sleep_fn=rr_sleeps.append,
    )
    hits = rr_client.rerank("query", ["doc0", "doc1"], top_n=2)
    assert [(h.index, h.score) for h in hits] == [(1, 0.88), (0, 0.41)]
    assert rr_sleeps == [3.0]

    # Symlink --out refusal + --categories-file CLI + find --semantic --md + archive stats embeddings
    db_path = tmp_path / "archive.db"
    _seed_archive(db_path, [("M1", "u1", "开源代码项目", "saved")])
    cats_file = tmp_path / "custom.json"
    cats_file.write_text(json.dumps({"代码": "Python 开源代码"}, ensure_ascii=False), encoding="utf-8")
    target_real = tmp_path / "real.json"
    target_real.write_text("keep", encoding="utf-8")
    sym_out = tmp_path / "sym.json"
    sym_out.symlink_to(target_real)

    monkeypatch.setenv("OPENAI_API_KEY", "K_TEST")

    def fake_oai(url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str) -> HttpResponse:
        texts = payload["input"]
        return HttpResponse(
            status_code=200,
            text=json.dumps({"data": [{"index": i, "embedding": _vec_for_topic(t)} for i, t in enumerate(texts)]}),
            headers={},
        )

    runner = CliRunner()
    with mock.patch("threads_cli.semantic._default_http_post", side_effect=fake_oai):
        r_sym = runner.invoke(
            cli,
            [
                "tag",
                "--db",
                str(db_path),
                "--provider",
                "openai",
                "--categories-file",
                str(cats_file),
                "--out",
                str(sym_out),
                "--json",
            ],
        )
        assert r_sym.exit_code == 2
        assert target_real.read_text(encoding="utf-8") == "keep"

        r_md = runner.invoke(
            cli,
            ["find", "开源代码", "--db", str(db_path), "--semantic", "--provider", "openai", "--md"],
        )
        assert r_md.exit_code == 0, r_md.output
        assert "Threads Semantic Search" in r_md.output
        assert "开源代码项目" in r_md.output

    r_stats = runner.invoke(cli, ["archive", "stats", "--db", str(db_path), "--json"])
    assert r_stats.exit_code == 0, r_stats.output
    stats_env = json.loads(r_stats.output)
    assert stats_env["data"]["embeddings"]["text-embedding-3-small"] == 1


def test_v020_boundary_guards_scopes_chunking_and_gemini_subchunking(tmp_path: Path) -> None:
    """Verify #157 defensive guards: >500 codes SQLite chunking & >100 Gemini batch sub-chunking."""
    # 1. > 1,000 posts in archive -> _scopes_for_codes chunks at 500 cleanly without SQLite param limit errors
    db_path = tmp_path / "large_archive.db"
    groups = [_make_group(f"C_{i:04d}", "bulk", f"Post #{i}") for i in range(1050)]
    with ArchiveStore(db_path) as store:
        store.upsert_groups(groups, scope="saved", source="live")
        all_posts = store.list_posts_in_scope(scope="all")
        assert len(all_posts) == 1050
        assert all(p["scopes"] == ["saved"] for p in all_posts)
        # Also verify duplicate codes input still yields unique scopes cleanly
        scope_map = store._scopes_for_codes([f"C_{i:04d}" for i in range(1050)] + ["C_0000", "C_0500"])
        assert len(scope_map) == 1050
        assert scope_map["C_0000"] == ["saved"]

    # 2. Gemini _embed_gemini with 125 texts must sub-chunk into 100 + 25 (<= 100 per API request)
    chunk_sizes: list[int] = []

    def fake_gemini_batch(
        url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int, proxy: str
    ) -> HttpResponse:
        reqs = payload["requests"]
        chunk_sizes.append(len(reqs))
        assert len(reqs) <= 100
        return HttpResponse(
            status_code=200,
            text=json.dumps({"embeddings": [{"values": [1.0, float(i)]} for i in range(len(reqs))]}),
            headers={},
        )

    client = EmbeddingClient(provider="gemini", api_key="TEST_KEY", http_post=fake_gemini_batch)
    vecs = client.embed_texts([f"text-{i}" for i in range(125)], task_type="RETRIEVAL_DOCUMENT")
    assert len(vecs) == 125
    assert chunk_sizes == [100, 25]


