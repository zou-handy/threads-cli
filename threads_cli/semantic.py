"""Opt-in embedding vector classification and rerank semantic search for threads-cli.

Zero heavy ML dependencies (no numpy/torch): stores L2-normalized IEEE-754 float32
vectors in the local SQLite archive (``post_embeddings``) using Python stdlib
``array('f')`` and computes cosine similarity in pure standard library Python 3.10+.

Supports:
- Gemini Embeddings (``GEMINI_API_KEY``, ``batchEmbedContents``, 429 retry/backoff)
- OpenAI-compatible Embeddings (``OPENAI_API_KEY`` + ``--base-url``, covering OpenAI,
  SiliconFlow ``BAAI/bge-m3``, Ollama ``/v1/embeddings``, etc.)
- Standard ``POST /rerank`` cross-encoder rerankers (SiliconFlow
  ``BAAI/bge-reranker-v2-m3``, Jina, Cohere)

Security contract:
- API keys are NEVER placed in URL query strings, printed to stdout/stderr, written
  into SQLite, or embedded in exception messages.
- Redirects are strictly disabled on authenticated API calls to prevent credential
  leakage across redirect hops.
"""

from __future__ import annotations

import array
import hashlib
import json
import math
import operator
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from .archive import ArchiveStore
from .exceptions import (
    AuthenticationError,
    InvalidInputError,
    NetworkError,
    NotFoundError,
    RateLimitError,
    SchemaChangedError,
    ThreadsError,
)

try:
    from curl_cffi import requests as cffi_requests
except Exception:  # pragma: no cover
    cffi_requests = None  # type: ignore[assignment]

_SUMPROD: Callable[[Any, Any], float] | None = getattr(math, "sumprod", None)

DEFAULT_EMBED_PROVIDER = "gemini"
DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_GEMINI_MODEL = "models/gemini-embedding-2"
DEFAULT_GEMINI_DIM = 768

DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_OPENAI_MODEL = "text-embedding-3-small"

DEFAULT_SILICONFLOW_BASE_URL = "https://api.siliconflow.cn/v1"
DEFAULT_SILICONFLOW_MODEL = "BAAI/bge-m3"

DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1"
DEFAULT_OLLAMA_MODEL = "nomic-embed-text"

DEFAULT_RERANK_URL = "https://api.siliconflow.cn/v1/rerank"
DEFAULT_RERANK_MODEL = "BAAI/bge-reranker-v2-m3"

DEFAULT_TAG_THRESHOLD = 0.62
DEFAULT_TAG_MARGIN = 0.0
DEFAULT_BATCH_SIZE = 24
GEMINI_MAX_BATCH_SIZE = 100
DEFAULT_RERANK_CANDIDATES = 30
DEFAULT_HTTP_TIMEOUT = 60
DEFAULT_MAX_RETRIES = 5

SUPPORTED_EMBED_PROVIDERS = ("gemini", "openai", "siliconflow", "ollama")

_MAX_WEB_CATS = 50
_MAX_WEB_CAT_NAME_LEN = 24
_MAX_WEB_CODES_PER_CAT = 10000
_MAX_WEB_CODE_LEN = 120
_CTRL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
_WHITESPACE_RE = re.compile(r"\s+")
_BEARER_SECRET_RE = re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}", re.IGNORECASE)
_QUERY_SECRET_RE = re.compile(r"([?&](?:key|api_key|apikey|token)=)[^&\s]+", re.IGNORECASE)
_RETRY_DELAY_RE = re.compile(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"')
_QUOTA_ID_RE = re.compile(r'"quotaId"\s*:\s*"([^"]+)"')
_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


@dataclass(frozen=True)
class CategoryPrototype:
    """Semantic prototype definition for zero-shot embedding classification."""

    id: str
    name: str
    description: str
    en: str = ""


# 14 Threads-native categories matching web/parser.js (13 built-ins + meme)
# Evaluated in Stage 1 benchmark (T=0.62 -> 90.8% precision, 3.5x rule coverage).
DEFAULT_CATEGORIES: tuple[CategoryPrototype, ...] = (
    CategoryPrototype(
        id="mind",
        name="观点心理",
        en="Mindset",
        description="观点思考、心理健康、原生家庭、情绪价值、精神内耗、哲学反思、自我成长、认知边界、人生感悟与处世观察",
    ),
    CategoryPrototype(
        id="career",
        name="职场学习",
        en="Career & Study",
        description="职场经验、求职面试、简历投递、秋招实习、薪资待遇、转行跳槽、职场沟通、工作复盘、技能学习与职业发展",
    ),
    CategoryPrototype(
        id="life",
        name="生活好物",
        en="Lifestyle",
        description="日常生活、穿搭护肤、彩妆保养、居家收纳、好物测评、租房家居、健身运动、睡眠养生与养猫养狗宠物日常",
    ),
    CategoryPrototype(
        id="tech",
        name="科技AI",
        en="Tech & AI",
        description="科技数码、人工智能大模型、AI Agent、编程开发、开源软件、命令行工具、硬件芯片、技术架构与独立开发",
    ),
    CategoryPrototype(
        id="finance",
        name="财经商业",
        en="Finance & Biz",
        description="投资理财、美股基金、宏观经济、商业模式、创业变现、定价营销、消费观、个人资产配置与行业分析",
    ),
    CategoryPrototype(
        id="travel",
        name="旅行攻略",
        en="Travel",
        description="旅行游记、自由行攻略、机票酒店、签证护照、城市漫步、日韩欧美东南亚景点体验、露营滑雪与出境游",
    ),
    CategoryPrototype(
        id="food",
        name="美食探店",
        en="Food & Cafes",
        description="美食探店、餐厅咖啡馆、奶茶甜品、日料火锅烧烤、做饭菜谱、外卖评测、饮品酒水与本地小吃推荐",
    ),
    CategoryPrototype(
        id="media",
        name="影音书单",
        en="Media & Books",
        description="电影影评、剧集番剧、动漫漫画、好书书单、小说阅读、播客推荐、独立音乐演出、展览与电子游戏体验",
    ),
    CategoryPrototype(
        id="design",
        name="设计审美",
        en="Design",
        description="平面与交互设计、UI UX 排版字体、配色视觉美学、品牌插画、建筑空间、胶片摄影构图调色与审美灵感",
    ),
    CategoryPrototype(
        id="tools",
        name="效率工具",
        en="Tools",
        description="效率神器、知识管理第二大脑、笔记软件工作流、Notion Obsidian、浏览器插件、自动化脚本与实用在线工具",
    ),
    CategoryPrototype(
        id="kpop",
        name="追星韩娱",
        en="K-pop & Fandom",
        description="韩娱追星、K-pop 男女团爱豆、打歌舞台直拍、回归新专小卡、演唱会巡演安可、签售饭撒与饭圈日常",
    ),
    CategoryPrototype(
        id="romance",
        name="恋爱亲密",
        en="Love & Intimacy",
        description="恋爱感情、亲密关系、依恋类型、暧昧脱单、前任分手、相亲婚姻观、两性性教育、生理期健康与情感互动",
    ),
    CategoryPrototype(
        id="campus",
        name="校园大学",
        en="Campus & Uni",
        description="大学校园生活、宿舍室友、早八选课抢课、期末考试挂科、绩点奖学金、毕业论文答辩、导员查寝与考研保研日常",
    ),
    CategoryPrototype(
        id="meme",
        name="脆味热梗",
        en="Memes & Humor",
        description="Threads 搞笑段子、幽默吐槽、冷面反讽、生活糗事、抽象热梗、神反转金句、地狱笑话与轻松整活内容",
    ),
)


@dataclass(frozen=True)
class HttpResponse:
    """Minimal transport-agnostic HTTP response representation."""

    status_code: int
    text: str
    headers: dict[str, str]


HttpPostFn = Callable[[str, dict[str, str], dict[str, Any], int, str], HttpResponse]


@dataclass(frozen=True)
class RerankResult:
    """Single reranked candidate pointing back into the submitted document list."""

    index: int
    score: float


@dataclass(frozen=True)
class EmbeddingSyncResult:
    """Summary of incremental SQLite vector synchronization for a set of posts."""

    vectors: dict[str, array.array[float]]
    reused: int
    computed: int
    skipped_empty: int
    dim: int


@dataclass(frozen=True)
class TagAssignment:
    """Single post classification result above threshold and margin."""

    code: str
    category_id: str
    category_name: str
    score: float
    margin: float


@dataclass(frozen=True)
class TaggingReport:
    """Complete result of ``threads-cli tag``."""

    provider: str
    model: str
    scope: str
    threshold: float
    margin: float
    total_posts: int
    posts_with_text: int
    posts_skipped_empty: int
    embeddings_reused: int
    embeddings_computed: int
    tagged_posts: int
    untagged_posts: int
    category_counts: dict[str, int]
    threads_memory_tags: dict[str, list[str]]
    assignments: list[TagAssignment]


@dataclass(frozen=True)
class SemanticSearchReport:
    """Complete result of ``threads-cli find <query> --semantic``."""

    query: str
    provider: str
    model: str
    scope: str
    reranked: bool
    rerank_model: str | None
    total_posts: int
    posts_with_text: int
    embeddings_reused: int
    embeddings_computed: int
    candidates_considered: int
    results: list[dict[str, Any]]


# ---------------------------------------------------------------------------
# Pure stdlib vector math & float32 BLOB serialization
# ---------------------------------------------------------------------------


def compute_text_hash(text: str) -> str:
    """Stable SHA-256 hex digest used for SQLite incremental cache invalidation."""
    return hashlib.sha256(text.strip().encode("utf-8")).hexdigest()


def dot_product(a: Sequence[float], b: Sequence[float]) -> float:
    """Pure-stdlib dot product (uses C ``math.sumprod`` on 3.12+, falls back cleanly on 3.10+)."""
    if len(a) != len(b) or not a:
        return 0.0
    if _SUMPROD is not None:
        return float(_SUMPROD(a, b))
    return float(sum(map(operator.mul, a, b)))


def l2_normalize(vec: Sequence[float]) -> list[float]:
    """L2-normalize a float vector; returns all zeros if norm is effectively zero."""
    if not vec:
        return []
    vals = [float(x) for x in vec]
    for x in vals:
        if not math.isfinite(x):
            raise SchemaChangedError("Embedding vector contains non-finite value (NaN/Inf).")
    norm_sq = dot_product(vals, vals)
    if norm_sq <= 1e-24:
        return [0.0] * len(vals)
    inv = 1.0 / math.sqrt(norm_sq)
    return [x * inv for x in vals]


def pack_vector_f32(vec: Sequence[float], *, normalize: bool = True) -> bytes:
    """Serialize float sequence to little-endian IEEE-754 float32 BLOB via ``array('f')``."""
    if not vec:
        raise SchemaChangedError("Cannot pack an empty embedding vector.")
    vals = l2_normalize(vec) if normalize else [float(x) for x in vec]
    if not normalize:
        for x in vals:
            if not math.isfinite(x):
                raise SchemaChangedError("Embedding vector contains non-finite value (NaN/Inf).")
    arr = array.array("f", vals)
    if sys.byteorder != "little":  # pragma: no cover
        arr.byteswap()
    return arr.tobytes()


def unpack_vector_f32(blob: bytes, expected_dim: int | None = None) -> array.array[float]:
    """Deserialize little-endian float32 BLOB back into ``array('f')``."""
    if not blob or len(blob) % 4 != 0:
        raise SchemaChangedError("Corrupted float32 embedding BLOB length.")
    dim = len(blob) // 4
    if expected_dim is not None and dim != expected_dim:
        raise SchemaChangedError(
            f"Embedding BLOB dimension mismatch: expected {expected_dim}, got {dim}."
        )
    arr: array.array[float] = array.array("f")
    arr.frombytes(blob)
    if sys.byteorder != "little":  # pragma: no cover
        arr.byteswap()
    return arr


def cosine_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    """Pure-stdlib cosine similarity in ``[-1.0, 1.0]`` (returns 0.0 on empty/mismatched/zero vectors)."""
    if not a or len(a) != len(b):
        return 0.0
    na_sq = dot_product(a, a)
    nb_sq = dot_product(b, b)
    if na_sq <= 1e-24 or nb_sq <= 1e-24:
        return 0.0
    raw = dot_product(a, b) / math.sqrt(na_sq * nb_sq)
    if raw > 1.0:
        return 1.0
    if raw < -1.0:
        return -1.0
    return float(raw)


# ---------------------------------------------------------------------------
# Category names, web parseAiTagPack compatibility & custom prototypes loader
# ---------------------------------------------------------------------------


def sanitize_category_name(raw: str) -> str:
    """Normalize category name identically to ``web/parser.js`` ``parseAiTagPack()``."""
    cleaned = _CTRL_CHAR_RE.sub(" ", str(raw or ""))
    cleaned = _WHITESPACE_RE.sub(" ", cleaned).strip()
    return cleaned[:_MAX_WEB_CAT_NAME_LEN].strip()


def sanitize_post_code(raw: str) -> str:
    """Validate post code identically to ``web/parser.js`` ``normalizeAiTagCode()``."""
    s = str(raw or "").strip().strip("`'\"")
    if not s or len(s) > _MAX_WEB_CODE_LEN or _WHITESPACE_RE.search(s):
        return ""
    return s


def load_categories_file(path: str | Path) -> list[CategoryPrototype]:
    """Load custom category prototypes from JSON (or YAML) file.

    Accepted shapes:
    - ``{"分类名": "语义描述...", ...}``
    - ``[{"name": "分类名", "description": "语义描述...", "id": "opt"}]``
    - ``{"categories": <list or mapping>}``
    """
    p = Path(path).expanduser()
    if not p.is_file():
        raise InvalidInputError(f"Categories file not found: {p}")
    try:
        raw_text = p.read_text(encoding="utf-8")
    except OSError as exc:
        raise InvalidInputError(f"Unable to read categories file {p}: {exc}") from None

    parsed: Any
    if p.suffix.lower() in (".yaml", ".yml"):
        try:
            parsed = yaml.safe_load(raw_text)
        except yaml.YAMLError as exc:
            raise InvalidInputError(f"Invalid YAML in categories file {p}: {exc}") from None
    else:
        try:
            parsed = json.loads(raw_text)
        except json.JSONDecodeError:
            try:
                parsed = yaml.safe_load(raw_text)
            except yaml.YAMLError as exc:
                raise InvalidInputError(f"Invalid JSON in categories file {p}: {exc}") from None

    if isinstance(parsed, dict) and "categories" in parsed and len(parsed) <= 3:
        inner = parsed["categories"]
        if isinstance(inner, (list, dict)):
            parsed = inner

    out: list[CategoryPrototype] = []
    seen_lower: set[str] = set()

    def _add(cat_id: str, raw_name: str, raw_desc: str, en: str = "") -> None:
        name = sanitize_category_name(raw_name)
        desc = str(raw_desc or "").strip()
        if not name or not desc:
            raise InvalidInputError(
                "Every custom category must have a non-empty name and prototype description."
            )
        key = name.lower()
        if key in seen_lower:
            return
        if len(out) >= _MAX_WEB_CATS:
            raise InvalidInputError(f"Categories file exceeds maximum of {_MAX_WEB_CATS} categories.")
        seen_lower.add(key)
        eff_id = str(cat_id or "").strip() or f"cat_{len(out) + 1}"
        out.append(CategoryPrototype(id=eff_id, name=name, description=desc, en=en))

    if isinstance(parsed, dict):
        for k, v in parsed.items():
            if isinstance(v, str):
                _add(str(k), str(k), v)
            elif isinstance(v, dict):
                raw_name = str(v.get("name") or v.get("zh") or v.get("label") or k)
                raw_desc = str(
                    v.get("description") or v.get("prototype") or v.get("prompt") or v.get("text") or ""
                )
                _add(str(v.get("id") or k), raw_name, raw_desc, str(v.get("en") or ""))
            else:
                raise InvalidInputError(
                    f"Unsupported category value for '{k}': expected string description or object."
                )
    elif isinstance(parsed, list):
        for idx, item in enumerate(parsed, 1):
            if not isinstance(item, dict):
                raise InvalidInputError(
                    f"Category item #{idx} must be an object with 'name' and 'description'."
                )
            raw_name = str(item.get("name") or item.get("zh") or item.get("label") or item.get("id") or "")
            raw_desc = str(
                item.get("description")
                or item.get("prototype")
                or item.get("prompt")
                or item.get("text")
                or ""
            )
            _add(str(item.get("id") or f"cat_{idx}"), raw_name, raw_desc, str(item.get("en") or ""))
    else:
        raise InvalidInputError(
            "Categories file must be a JSON object mapping name->description or a list of category objects."
        )

    if not out:
        raise InvalidInputError(f"No valid categories found in {p}.")
    return out


def build_ai_tag_pack(tags_map: dict[str, list[str]]) -> dict[str, dict[str, list[str]]]:
    """Build strict ``{"threads_memory_tags": {...}}`` payload compatible with ``web/parser.js``."""
    clean_map: dict[str, list[str]] = {}
    seen_names_lower: dict[str, str] = {}
    for raw_name, raw_codes in tags_map.items():
        if len(clean_map) >= _MAX_WEB_CATS:
            break
        name = sanitize_category_name(raw_name)
        if not name:
            continue
        key = name.lower()
        target_name = seen_names_lower.get(key, name)
        bucket = clean_map.get(target_name, [])
        seen_codes = set(bucket)
        for raw_code in raw_codes:
            if len(bucket) >= _MAX_WEB_CODES_PER_CAT:
                break
            code = sanitize_post_code(raw_code)
            if code and code not in seen_codes:
                seen_codes.add(code)
                bucket.append(code)
        if bucket:
            seen_names_lower[key] = target_name
            clean_map[target_name] = bucket
    return {"threads_memory_tags": clean_map}


# ---------------------------------------------------------------------------
# Secret redaction, URL validation & safe HTTP transport
# ---------------------------------------------------------------------------


def redact_secrets(text: str, secrets: Sequence[str] = ()) -> str:
    """Scrub any API key values, Bearer tokens, or query key parameters from diagnostic text."""
    out = str(text or "")
    for sec in secrets:
        s = (sec or "").strip()
        if not s:
            continue
        out = out.replace(s, "[REDACTED]")
        quoted = urllib.parse.quote(s, safe="")
        if quoted and quoted != s:
            out = out.replace(quoted, "[REDACTED]")
    out = _BEARER_SECRET_RE.sub(r"\1[REDACTED]", out)
    out = _QUERY_SECRET_RE.sub(r"\1[REDACTED]", out)
    return out


def _validate_http_url(raw_url: str, *, label: str) -> str:
    url = (raw_url or "").strip()
    if not url or _WHITESPACE_RE.search(url) or _CTRL_CHAR_RE.search(url):
        raise InvalidInputError(f"Invalid {label}: must be a clean http(s) URL.")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise InvalidInputError(
            f"Invalid {label} '{url}': only http:// and https:// URLs with a hostname are allowed."
        )
    if parsed.username or parsed.password:
        raise InvalidInputError(f"Invalid {label}: embedded credentials in URL are not allowed.")
    return url


def _is_loopback_url(url: str) -> bool:
    host = (urllib.parse.urlparse(url).hostname or "").strip().lower()
    return host in _LOOPBACK_HOSTS


def _resolve_api_proxy(url: str, explicit_proxy: str = "") -> str:
    if explicit_proxy and explicit_proxy.strip():
        return explicit_proxy.strip()
    if _is_loopback_url(url):
        return ""
    for env_key in (
        "THREADS_CLI_PROXY",
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
    ):
        val = os.environ.get(env_key, "").strip()
        if val:
            return val
    return ""


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Fail-closed redirect blocker for stdlib urllib fallback (prevents credential leakage)."""

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> None:
        return None


def _default_http_post(
    url: str,
    headers: dict[str, str],
    payload: dict[str, Any],
    timeout: int,
    proxy: str,
) -> HttpResponse:
    """POST JSON reusing ``curl_cffi`` (with stdlib ``urllib.request`` fallback), redirects disabled."""
    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req_headers = {"Content-Type": "application/json", "Accept": "application/json", **headers}
    eff_proxy = _resolve_api_proxy(url, proxy)

    if cffi_requests is not None:
        kwargs: dict[str, Any] = {
            "headers": req_headers,
            "data": body_bytes,
            "timeout": timeout,
            "allow_redirects": False,
        }
        if eff_proxy:
            kwargs["proxies"] = {"http": eff_proxy, "https": eff_proxy}
        elif _is_loopback_url(url):
            # Explicitly bypass system/VPN proxies for local Ollama / loopback endpoints
            kwargs["proxies"] = {"http": "", "https": ""}
        resp = cffi_requests.post(url, **kwargs)
        resp_headers = {str(k).lower(): str(v) for k, v in resp.headers.items()}
        return HttpResponse(status_code=int(resp.status_code), text=str(resp.text), headers=resp_headers)

    handlers: list[Any] = [_NoRedirectHandler()]
    if eff_proxy:
        handlers.append(urllib.request.ProxyHandler({"http": eff_proxy, "https": eff_proxy}))
    elif _is_loopback_url(url):
        handlers.append(urllib.request.ProxyHandler({}))
    opener = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(url, data=body_bytes, headers=req_headers, method="POST")
    try:
        with opener.open(req, timeout=timeout) as resp_obj:
            raw = resp_obj.read().decode("utf-8", errors="replace")
            hdrs = {str(k).lower(): str(v) for k, v in resp_obj.headers.items()}
            return HttpResponse(status_code=int(resp_obj.status), text=raw, headers=hdrs)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        hdrs = {str(k).lower(): str(v) for k, v in exc.headers.items()} if exc.headers else {}
        return HttpResponse(status_code=int(exc.code), text=raw, headers=hdrs)


def _parse_retry_after(resp: HttpResponse) -> tuple[float | None, bool]:
    """Extract retry delay seconds and daily-cap hint from 429 response headers/body."""
    quota_ids = _QUOTA_ID_RE.findall(resp.text)
    is_daily = any("PerDay" in q or "Daily" in q for q in quota_ids)

    m = _RETRY_DELAY_RE.search(resp.text)
    if m:
        try:
            return float(m.group(1)), is_daily
        except ValueError:
            pass

    hdr_val = resp.headers.get("retry-after", "").strip()
    if hdr_val:
        try:
            return float(hdr_val), is_daily
        except ValueError:
            pass

    return None, is_daily


def _post_json_with_retry(
    *,
    url: str,
    headers: dict[str, str],
    payload: dict[str, Any],
    secrets: Sequence[str],
    service_label: str,
    timeout: int = DEFAULT_HTTP_TIMEOUT,
    proxy: str = "",
    max_retries: int = DEFAULT_MAX_RETRIES,
    http_post: HttpPostFn | None = None,
    sleep_fn: Callable[[float], None] | None = None,
) -> dict[str, Any]:
    """Execute JSON POST with 429/5xx backoff, redirect refusal, and strict secret redaction."""
    sender = http_post or _default_http_post
    sleeper = sleep_fn if sleep_fn is not None else time.sleep
    last_detail = "unknown error"

    for attempt in range(max_retries + 1):
        try:
            resp = sender(url, headers, payload, timeout, proxy)
        except ThreadsError:
            raise
        except Exception as exc:
            safe_exc = redact_secrets(f"{exc.__class__.__name__}: {exc}", secrets)
            last_detail = safe_exc
            if attempt < max_retries:
                sleeper(min(15.0, 1.5 * (attempt + 1)))
                continue
            raise NetworkError(f"{service_label} network request failed: {safe_exc}") from None

        status = resp.status_code
        safe_snippet = redact_secrets(resp.text[:320].replace("\n", " "), secrets)

        if 200 <= status < 300:
            try:
                parsed = json.loads(resp.text)
            except json.JSONDecodeError as exc:
                raise SchemaChangedError(
                    f"{service_label} returned non-JSON body (HTTP {status}): {exc.msg}"
                ) from None
            if not isinstance(parsed, dict):
                raise SchemaChangedError(
                    f"{service_label} returned unexpected JSON type (expected object)."
                )
            return parsed

        if 300 <= status < 400:
            raise NetworkError(
                f"{service_label} returned HTTP redirect ({status}); redirects are blocked to protect API keys. "
                "Specify the final endpoint URL via --base-url or --rerank-url."
            )

        if status in (401, 403):
            raise AuthenticationError(
                f"{service_label} rejected credentials (HTTP {status}): {safe_snippet}"
            )

        if status == 404:
            raise NotFoundError(
                f"{service_label} endpoint or model not found (HTTP 404): {safe_snippet}"
            )

        if status == 429:
            delay_hint, is_daily = _parse_retry_after(resp)
            last_detail = f"HTTP 429: {safe_snippet}"
            if is_daily:
                raise RateLimitError(
                    f"{service_label} daily quota exhausted (HTTP 429): {safe_snippet}"
                )
            if attempt < max_retries:
                backoff = (
                    min(65.0, max(0.5, delay_hint + 1.0))
                    if delay_hint is not None
                    else min(62.0, (2.0**attempt) * 2.0)
                )
                sleeper(backoff)
                continue
            raise RateLimitError(
                f"{service_label} rate limit persisted after {max_retries + 1} attempts: {safe_snippet}"
            )

        if status in (500, 502, 503, 504):
            last_detail = f"HTTP {status}: {safe_snippet}"
            if attempt < max_retries:
                sleeper(min(30.0, (2.0**attempt) * 1.5))
                continue
            raise NetworkError(
                f"{service_label} server error persisted (HTTP {status}): {safe_snippet}"
            )

        raise ThreadsError(f"{service_label} API error (HTTP {status}): {safe_snippet}")

    raise NetworkError(f"{service_label} request failed after retries: {last_detail}")


# ---------------------------------------------------------------------------
# Embedding & Rerank Clients
# ---------------------------------------------------------------------------


def normalize_provider(raw: str | None) -> str:
    prov = (raw or DEFAULT_EMBED_PROVIDER).strip().lower()
    if prov not in SUPPORTED_EMBED_PROVIDERS:
        raise InvalidInputError(
            f"Unsupported embedding provider '{raw}'. Supported: {', '.join(SUPPORTED_EMBED_PROVIDERS)}."
        )
    return prov


def resolve_embedding_defaults(
    provider: str,
    *,
    model: str | None = None,
    base_url: str | None = None,
) -> tuple[str, str, str]:
    """Return ``(canonical_provider, resolved_model, resolved_base_url)``."""
    prov = normalize_provider(provider)
    if prov == "gemini":
        raw_model = (model or DEFAULT_GEMINI_MODEL).strip()
        if not raw_model.startswith("models/"):
            raw_model = f"models/{raw_model}"
        eff_base = (base_url or DEFAULT_GEMINI_BASE_URL).strip().rstrip("/")
        _validate_http_url(eff_base, label="--base-url")
        return prov, raw_model, eff_base

    if prov == "siliconflow":
        eff_model = (model or DEFAULT_SILICONFLOW_MODEL).strip()
        eff_base = (base_url or DEFAULT_SILICONFLOW_BASE_URL).strip().rstrip("/")
    elif prov == "ollama":
        eff_model = (model or DEFAULT_OLLAMA_MODEL).strip()
        eff_base = (base_url or DEFAULT_OLLAMA_BASE_URL).strip().rstrip("/")
    else:
        eff_model = (model or DEFAULT_OPENAI_MODEL).strip()
        eff_base = (
            base_url
            or os.environ.get("OPENAI_BASE_URL", "").strip()
            or DEFAULT_OPENAI_BASE_URL
        ).strip().rstrip("/")

    if not eff_model:
        raise InvalidInputError("Embedding --model cannot be empty.")
    _validate_http_url(eff_base, label="--base-url")
    return prov, eff_model, eff_base


def resolve_cache_model_key(
    provider: str,
    model: str,
    dimensions: int | None = None,
) -> str:
    """Canonical ``post_embeddings.model`` key shared by dry-run planning and EmbeddingClient."""
    if dimensions is not None:
        if not (provider == "gemini" and "gemini-embedding-2" in model and dimensions == DEFAULT_GEMINI_DIM):
            return f"{model}@{dimensions}"
    return model


class EmbeddingClient:
    """Lightweight multi-provider embedding client (Gemini + OpenAI-compatible)."""

    def __init__(
        self,
        *,
        provider: str = DEFAULT_EMBED_PROVIDER,
        model: str | None = None,
        base_url: str | None = None,
        api_key: str | None = None,
        dimensions: int | None = None,
        timeout: int = DEFAULT_HTTP_TIMEOUT,
        proxy: str = "",
        max_retries: int = DEFAULT_MAX_RETRIES,
        http_post: HttpPostFn | None = None,
        sleep_fn: Callable[[float], None] | None = None,
    ) -> None:
        prov, eff_model, eff_base = resolve_embedding_defaults(
            provider, model=model, base_url=base_url
        )
        if dimensions is not None and dimensions <= 0:
            raise InvalidInputError("--dimensions must be a positive integer.")

        self.provider = prov
        self.model = eff_model
        self.base_url = eff_base
        self.dimensions = dimensions
        self.timeout = max(5, int(timeout))
        self.proxy = proxy
        self.max_retries = max(0, int(max_retries))
        self._http_post = http_post
        self._sleep_fn = sleep_fn
        self._api_key = self._resolve_api_key(api_key)

    @property
    def effective_dimensions(self) -> int | None:
        """Expected output dimensionality when fixed by provider defaults or ``--dimensions``."""
        if self.dimensions is not None:
            return self.dimensions
        if self.provider == "gemini" and "gemini-embedding-2" in self.model:
            return DEFAULT_GEMINI_DIM
        return None

    @property
    def cache_model_key(self) -> str:
        """Model identifier stored in ``post_embeddings.model``."""
        return resolve_cache_model_key(self.provider, self.model, self.dimensions)

    def _resolve_api_key(self, explicit: str | None) -> str:
        if explicit and explicit.strip():
            return explicit.strip()
        if self.provider == "gemini":
            for env_name in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
                val = os.environ.get(env_name, "").strip()
                if val:
                    return val
            return ""
        if self.provider == "siliconflow":
            for env_name in ("SILICONFLOW_API_KEY", "OPENAI_API_KEY"):
                val = os.environ.get(env_name, "").strip()
                if val:
                    return val
            return ""
        if self.provider == "ollama":
            return os.environ.get("OPENAI_API_KEY", "").strip()
        return os.environ.get("OPENAI_API_KEY", "").strip()

    def _require_api_key(self) -> str:
        if self._api_key:
            return self._api_key
        if self.provider == "gemini":
            raise AuthenticationError(
                "GEMINI_API_KEY environment variable is required for --provider gemini."
            )
        if _is_loopback_url(self.base_url):
            return ""
        if self.provider == "siliconflow":
            raise AuthenticationError(
                "SILICONFLOW_API_KEY or OPENAI_API_KEY environment variable is required for --provider siliconflow."
            )
        raise AuthenticationError(
            "OPENAI_API_KEY environment variable is required for remote OpenAI-compatible embedding endpoints."
        )

    def embed_texts(
        self,
        texts: Sequence[str],
        *,
        task_type: str = "RETRIEVAL_DOCUMENT",
    ) -> list[list[float]]:
        """Embed a batch of texts and return L2-normalized float vectors in input order."""
        if not texts:
            return []
        if self.provider == "gemini":
            return self._embed_gemini(texts, task_type=task_type)
        return self._embed_openai(texts)

    def _embed_gemini(self, texts: Sequence[str], *, task_type: str) -> list[list[float]]:
        api_key = self._require_api_key()
        url = f"{self.base_url}/{self.model}:batchEmbedContents"
        eff_dim = self.dimensions
        if eff_dim is None and "gemini-embedding-2" in self.model:
            eff_dim = DEFAULT_GEMINI_DIM

        out: list[list[float]] = []
        # Enforce Google's hard 100-item limit per batchEmbedContents request
        for start in range(0, len(texts), GEMINI_MAX_BATCH_SIZE):
            chunk = texts[start : start + GEMINI_MAX_BATCH_SIZE]
            requests_list: list[dict[str, Any]] = []
            for text in chunk:
                item: dict[str, Any] = {
                    "model": self.model,
                    "content": {"parts": [{"text": text}]},
                    "taskType": task_type,
                }
                if eff_dim is not None:
                    item["outputDimensionality"] = eff_dim
                requests_list.append(item)

            body = _post_json_with_retry(
                url=url,
                headers={"x-goog-api-key": api_key},
                payload={"requests": requests_list},
                secrets=(api_key,),
                service_label="Gemini Embeddings",
                timeout=self.timeout,
                proxy=self.proxy,
                max_retries=self.max_retries,
                http_post=self._http_post,
                sleep_fn=self._sleep_fn,
            )
            embeddings = body.get("embeddings")
            if not isinstance(embeddings, list) or len(embeddings) != len(chunk):
                raise SchemaChangedError(
                    f"Gemini Embeddings returned {len(embeddings) if isinstance(embeddings, list) else 'invalid'} "
                    f"vectors for batch of {len(chunk)}."
                )
            for entry in embeddings:
                if not isinstance(entry, dict) or not isinstance(entry.get("values"), list):
                    raise SchemaChangedError("Gemini Embeddings entry missing 'values' float list.")
                vals = entry["values"]
                if not vals:
                    raise SchemaChangedError("Gemini Embeddings returned an empty vector.")
                out.append(l2_normalize(vals))
        return out

    def _embed_openai(self, texts: Sequence[str]) -> list[list[float]]:
        api_key = self._require_api_key()
        url = (
            self.base_url
            if self.base_url.endswith("/embeddings")
            else f"{self.base_url}/embeddings"
        )
        headers: dict[str, str] = {}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        payload: dict[str, Any] = {
            "model": self.model,
            "input": list(texts),
        }
        if self.dimensions is not None:
            payload["dimensions"] = self.dimensions

        body = _post_json_with_retry(
            url=url,
            headers=headers,
            payload=payload,
            secrets=(api_key,) if api_key else (),
            service_label="OpenAI-compatible Embeddings",
            timeout=self.timeout,
            proxy=self.proxy,
            max_retries=self.max_retries,
            http_post=self._http_post,
            sleep_fn=self._sleep_fn,
        )
        raw_data = body.get("data")
        if not isinstance(raw_data, list) or len(raw_data) != len(texts):
            raise SchemaChangedError(
                f"OpenAI-compatible Embeddings returned {len(raw_data) if isinstance(raw_data, list) else 'invalid'} "
                f"vectors for batch of {len(texts)}."
            )
        indexed: list[tuple[int, list[float]]] = []
        for pos, entry in enumerate(raw_data):
            if not isinstance(entry, dict) or not isinstance(entry.get("embedding"), list):
                raise SchemaChangedError("OpenAI-compatible Embeddings entry missing 'embedding' list.")
            emb = entry["embedding"]
            if not emb:
                raise SchemaChangedError("OpenAI-compatible Embeddings returned an empty vector.")
            raw_idx = entry.get("index", pos)
            try:
                idx = int(raw_idx)
            except (TypeError, ValueError):
                idx = pos
            indexed.append((idx, l2_normalize(emb)))
        indexed.sort(key=lambda pair: pair[0])
        return [vec for _, vec in indexed]


def _normalize_rerank_url(raw_url: str | None) -> str:
    candidate = (
        raw_url
        or os.environ.get("THREADS_CLI_RERANK_URL", "").strip()
        or os.environ.get("RERANK_BASE_URL", "").strip()
        or DEFAULT_RERANK_URL
    ).strip().rstrip("/")
    _validate_http_url(candidate, label="--rerank-url")
    path = urllib.parse.urlparse(candidate).path.rstrip("/")
    if path in ("", "/v1", "/v2"):
        return f"{candidate}/rerank"
    return candidate


class RerankClient:
    """Standard ``POST /rerank`` client compatible with SiliconFlow, Jina, and Cohere."""

    def __init__(
        self,
        *,
        url: str | None = None,
        model: str | None = None,
        api_key: str | None = None,
        timeout: int = DEFAULT_HTTP_TIMEOUT,
        proxy: str = "",
        max_retries: int = DEFAULT_MAX_RETRIES,
        http_post: HttpPostFn | None = None,
        sleep_fn: Callable[[float], None] | None = None,
    ) -> None:
        self.url = _normalize_rerank_url(url)
        self.model = (
            model
            or os.environ.get("THREADS_CLI_RERANK_MODEL", "").strip()
            or DEFAULT_RERANK_MODEL
        ).strip()
        if not self.model:
            raise InvalidInputError("--rerank-model cannot be empty.")
        self.timeout = max(5, int(timeout))
        self.proxy = proxy
        self.max_retries = max(0, int(max_retries))
        self._http_post = http_post
        self._sleep_fn = sleep_fn
        self._api_key = self._resolve_api_key(api_key)

    def _resolve_api_key(self, explicit: str | None) -> str:
        if explicit and explicit.strip():
            return explicit.strip()
        for env_name in (
            "RERANK_API_KEY",
            "SILICONFLOW_API_KEY",
            "JINA_API_KEY",
            "COHERE_API_KEY",
            "OPENAI_API_KEY",
        ):
            val = os.environ.get(env_name, "").strip()
            if val:
                return val
        return ""

    def _require_api_key(self) -> str:
        if self._api_key:
            return self._api_key
        if _is_loopback_url(self.url):
            return ""
        raise AuthenticationError(
            "Rerank API key is required: pass --rerank-key or set RERANK_API_KEY."
        )

    def rerank(
        self,
        query: str,
        documents: Sequence[str],
        *,
        top_n: int,
    ) -> list[RerankResult]:
        """Rerank ``documents`` against ``query`` and return top results ordered by relevance."""
        if not documents or top_n <= 0:
            return []
        api_key = self._require_api_key()
        headers: dict[str, str] = {}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        eff_top_n = min(int(top_n), len(documents))
        payload: dict[str, Any] = {
            "model": self.model,
            "query": query,
            "documents": list(documents),
            "top_n": eff_top_n,
        }
        body = _post_json_with_retry(
            url=self.url,
            headers=headers,
            payload=payload,
            secrets=(api_key,) if api_key else (),
            service_label="Rerank API",
            timeout=self.timeout,
            proxy=self.proxy,
            max_retries=self.max_retries,
            http_post=self._http_post,
            sleep_fn=self._sleep_fn,
        )
        raw_results = body.get("results")
        if raw_results is None:
            raw_results = body.get("data")
        if not isinstance(raw_results, list):
            raise SchemaChangedError("Rerank API response missing 'results' list.")

        best_by_idx: dict[int, float] = {}
        for item in raw_results:
            if not isinstance(item, dict):
                continue
            raw_idx = item.get("index")
            raw_score = item.get("relevance_score", item.get("score"))
            if raw_idx is None or raw_score is None:
                continue
            try:
                idx = int(raw_idx)
                score = float(raw_score)
            except (TypeError, ValueError):
                continue
            if not (0 <= idx < len(documents)) or not math.isfinite(score):
                continue
            prev = best_by_idx.get(idx)
            if prev is None or score > prev:
                best_by_idx[idx] = score

        if not best_by_idx:
            raise SchemaChangedError("Rerank API returned no valid scored document indices.")

        ordered = sorted(best_by_idx.items(), key=lambda pair: (-pair[1], pair[0]))
        return [RerankResult(index=idx, score=score) for idx, score in ordered[:eff_top_n]]


# ---------------------------------------------------------------------------
# High-level pipelines: Incremental Cache Sync, Tagging, Semantic Search
# ---------------------------------------------------------------------------


def plan_post_embeddings(
    store: ArchiveStore,
    posts: Sequence[dict[str, Any]],
    *,
    model_key: str,
    expected_dim: int | None = None,
) -> tuple[list[tuple[dict[str, Any], str, str]], int, int]:
    """Inspect cache without network calls. Returns ``(text_posts, cached_count, missing_count)``."""
    text_posts: list[tuple[dict[str, Any], str, str]] = []
    for rec in posts:
        txt = ArchiveStore.build_embed_text(rec)
        if not txt:
            continue
        text_posts.append((rec, txt, compute_text_hash(txt)))

    codes = [str(rec["code"]) for rec, _, _ in text_posts]
    cached = store.get_embeddings(model_key, codes)
    hit = 0
    miss = 0
    for rec, _, text_hash in text_posts:
        entry = cached.get(str(rec["code"]))
        if (
            entry is not None
            and entry[0] == text_hash
            and entry[1] > 0
            and len(entry[2]) == entry[1] * 4
            and (expected_dim is None or entry[1] == expected_dim)
        ):
            hit += 1
        else:
            miss += 1
    return text_posts, hit, miss


def ensure_post_embeddings(
    store: ArchiveStore,
    posts: Sequence[dict[str, Any]],
    embedder: EmbeddingClient,
    *,
    batch_size: int = DEFAULT_BATCH_SIZE,
) -> EmbeddingSyncResult:
    """Incrementally embed posts with text, reusing SQLite cache when ``text_hash`` matches."""
    if batch_size <= 0:
        raise InvalidInputError("--batch-size must be a positive integer.")

    model_key = embedder.cache_model_key
    expected_dim = embedder.dimensions
    text_posts: list[tuple[str, str, str]] = []
    skipped_empty = 0
    for rec in posts:
        txt = ArchiveStore.build_embed_text(rec)
        if not txt:
            skipped_empty += 1
            continue
        text_posts.append((str(rec["code"]), txt, compute_text_hash(txt)))

    codes = [c for c, _, _ in text_posts]
    cached = store.get_embeddings(model_key, codes)

    vectors: dict[str, array.array[float]] = {}
    to_embed: list[tuple[str, str, str]] = []
    reused = 0
    dim = 0

    for code, txt, text_hash in text_posts:
        entry = cached.get(code)
        if (
            entry is not None
            and entry[0] == text_hash
            and entry[1] > 0
            and len(entry[2]) == entry[1] * 4
            and (expected_dim is None or entry[1] == expected_dim)
        ):
            try:
                vec_arr = unpack_vector_f32(entry[2], entry[1])
            except SchemaChangedError:
                to_embed.append((code, txt, text_hash))
                continue
            vectors[code] = vec_arr
            dim = entry[1]
            reused += 1
        else:
            to_embed.append((code, txt, text_hash))

    computed = 0
    for start in range(0, len(to_embed), batch_size):
        batch = to_embed[start : start + batch_size]
        batch_vecs = embedder.embed_texts(
            [txt for _, txt, _ in batch],
            task_type="RETRIEVAL_DOCUMENT",
        )
        db_rows: list[tuple[str, str, int, bytes]] = []
        for (code, _, text_hash), vec in zip(batch, batch_vecs):
            blob = pack_vector_f32(vec, normalize=True)
            vdim = len(vec)
            vec_arr = unpack_vector_f32(blob, vdim)
            vectors[code] = vec_arr
            dim = vdim
            db_rows.append((code, text_hash, vdim, blob))
        # Checkpoint every completed batch immediately to SQLite
        store.upsert_embeddings(model_key, db_rows)
        computed += len(batch)

    return EmbeddingSyncResult(
        vectors=vectors,
        reused=reused,
        computed=computed,
        skipped_empty=skipped_empty,
        dim=dim,
    )


def classify_posts_by_embedding(
    store: ArchiveStore,
    embedder: EmbeddingClient,
    *,
    scope: str = "all",
    threshold: float = DEFAULT_TAG_THRESHOLD,
    margin: float = DEFAULT_TAG_MARGIN,
    categories: Sequence[CategoryPrototype] = DEFAULT_CATEGORIES,
    batch_size: int = DEFAULT_BATCH_SIZE,
) -> TaggingReport:
    """Incrementally embed archive posts and assign categories by cosine similarity."""
    if not (-1.0 <= threshold <= 1.0) or not math.isfinite(threshold):
        raise InvalidInputError("--threshold must be between -1.0 and 1.0.")
    if margin < 0.0 or not math.isfinite(margin):
        raise InvalidInputError("--margin must be >= 0.0.")
    if not categories:
        raise InvalidInputError("At least one category prototype is required.")

    posts = store.list_posts_in_scope(scope=scope)
    sync_res = ensure_post_embeddings(store, posts, embedder, batch_size=batch_size)

    if not sync_res.vectors:
        return TaggingReport(
            provider=embedder.provider,
            model=embedder.model,
            scope=scope,
            threshold=threshold,
            margin=margin,
            total_posts=len(posts),
            posts_with_text=0,
            posts_skipped_empty=sync_res.skipped_empty,
            embeddings_reused=0,
            embeddings_computed=0,
            tagged_posts=0,
            untagged_posts=0,
            category_counts={},
            threads_memory_tags={},
            assignments=[],
        )

    proto_vecs_raw: list[list[float]] = []
    proto_descs = [c.description for c in categories]
    for start in range(0, len(proto_descs), batch_size):
        proto_vecs_raw.extend(
            embedder.embed_texts(
                proto_descs[start : start + batch_size],
                task_type="RETRIEVAL_QUERY",
            )
        )
    proto_vecs = [array.array("f", l2_normalize(v)) for v in proto_vecs_raw]

    raw_buckets: dict[str, list[str]] = {c.name: [] for c in categories}
    assignments: list[TagAssignment] = []
    tagged_posts = 0
    untagged_posts = 0

    for rec in posts:
        code = str(rec["code"])
        pvec = sync_res.vectors.get(code)
        if pvec is None:
            continue

        scored: list[tuple[float, int, CategoryPrototype]] = []
        for idx, (cat, cvec) in enumerate(zip(categories, proto_vecs)):
            sim = cosine_similarity(pvec, cvec)
            scored.append((sim, -idx, cat))
        scored.sort(reverse=True)

        top1_score, _, top1_cat = scored[0]
        top2_score = scored[1][0] if len(scored) > 1 else 0.0
        actual_margin = top1_score - top2_score

        if top1_score >= threshold and actual_margin >= margin:
            raw_buckets[top1_cat.name].append(code)
            assignments.append(
                TagAssignment(
                    code=code,
                    category_id=top1_cat.id,
                    category_name=top1_cat.name,
                    score=round(top1_score, 6),
                    margin=round(actual_margin, 6),
                )
            )
            tagged_posts += 1
        else:
            untagged_posts += 1

    # Order categories by descending match count (stable tie-break by prototype order)
    ordered_buckets: dict[str, list[str]] = {}
    proto_order = {c.name: idx for idx, c in enumerate(categories)}
    for cat_name, codes_list in sorted(
        raw_buckets.items(),
        key=lambda kv: (-len(kv[1]), proto_order.get(kv[0], 999)),
    ):
        if codes_list:
            ordered_buckets[cat_name] = codes_list

    pack = build_ai_tag_pack(ordered_buckets)
    clean_tags = pack["threads_memory_tags"]
    cat_counts = {name: len(codes_list) for name, codes_list in clean_tags.items()}

    return TaggingReport(
        provider=embedder.provider,
        model=embedder.model,
        scope=scope,
        threshold=threshold,
        margin=margin,
        total_posts=len(posts),
        posts_with_text=len(sync_res.vectors),
        posts_skipped_empty=sync_res.skipped_empty,
        embeddings_reused=sync_res.reused,
        embeddings_computed=sync_res.computed,
        tagged_posts=tagged_posts,
        untagged_posts=untagged_posts,
        category_counts=cat_counts,
        threads_memory_tags=clean_tags,
        assignments=assignments,
    )


def semantic_search_posts(
    store: ArchiveStore,
    embedder: EmbeddingClient,
    query: str,
    *,
    scope: str = "all",
    author: str | None = None,
    top_k: int = 20,
    reranker: RerankClient | None = None,
    rerank_candidates: int = DEFAULT_RERANK_CANDIDATES,
    batch_size: int = DEFAULT_BATCH_SIZE,
) -> SemanticSearchReport:
    """Two-stage semantic search: SQLite cached cosine coarse recall + optional cross-encoder rerank."""
    clean_q = (query or "").strip()
    if not clean_q:
        raise InvalidInputError("Semantic search requires a non-empty query.")
    if top_k <= 0:
        raise InvalidInputError("--top-k must be a positive integer.")
    if rerank_candidates <= 0:
        raise InvalidInputError("--rerank-candidates must be a positive integer.")

    posts = store.list_posts_in_scope(scope=scope, author=author)
    sync_res = ensure_post_embeddings(store, posts, embedder, batch_size=batch_size)

    if not sync_res.vectors:
        return SemanticSearchReport(
            query=clean_q,
            provider=embedder.provider,
            model=embedder.model,
            scope=scope,
            reranked=reranker is not None,
            rerank_model=reranker.model if reranker is not None else None,
            total_posts=len(posts),
            posts_with_text=0,
            embeddings_reused=0,
            embeddings_computed=0,
            candidates_considered=0,
            results=[],
        )

    q_vec_raw = embedder.embed_texts([clean_q], task_type="RETRIEVAL_QUERY")[0]
    q_vec = array.array("f", l2_normalize(q_vec_raw))

    scored_rows: list[tuple[float, int, dict[str, Any], str]] = []
    for idx, rec in enumerate(posts):
        code = str(rec["code"])
        pvec = sync_res.vectors.get(code)
        if pvec is None:
            continue
        sim = cosine_similarity(q_vec, pvec)
        scored_rows.append((sim, -idx, rec, ArchiveStore.build_embed_text(rec)))

    scored_rows.sort(key=lambda item: (item[0], item[1]), reverse=True)

    if reranker is None:
        final_rows: list[dict[str, Any]] = []
        for sim, _, rec, _ in scored_rows[:top_k]:
            enriched = dict(rec)
            enriched["semanticScore"] = round(sim, 6)
            final_rows.append(enriched)
        return SemanticSearchReport(
            query=clean_q,
            provider=embedder.provider,
            model=embedder.model,
            scope=scope,
            reranked=False,
            rerank_model=None,
            total_posts=len(posts),
            posts_with_text=len(sync_res.vectors),
            embeddings_reused=sync_res.reused,
            embeddings_computed=sync_res.computed,
            candidates_considered=len(scored_rows),
            results=final_rows,
        )

    pool_size = max(top_k, rerank_candidates)
    coarse_pool = scored_rows[:pool_size]
    reranked_hits = reranker.rerank(
        clean_q,
        [embed_txt for _, _, _, embed_txt in coarse_pool],
        top_n=top_k,
    )
    final_rows = []
    for hit in reranked_hits:
        sim, _, rec, _ = coarse_pool[hit.index]
        enriched = dict(rec)
        enriched["semanticScore"] = round(sim, 6)
        enriched["rerankScore"] = round(hit.score, 6)
        final_rows.append(enriched)

    return SemanticSearchReport(
        query=clean_q,
        provider=embedder.provider,
        model=embedder.model,
        scope=scope,
        reranked=True,
        rerank_model=reranker.model,
        total_posts=len(posts),
        posts_with_text=len(sync_res.vectors),
        embeddings_reused=sync_res.reused,
        embeddings_computed=sync_res.computed,
        candidates_considered=len(coarse_pool),
        results=final_rows,
    )
