"""GraphQL payload helpers, error classification, and dynamic query discovery."""

from __future__ import annotations

import html as html_lib
import json
import re
import urllib.request
from typing import Any

from .constants import ASBD_ID, IG_APP_ID, THREADS_ORIGIN, get_accept_language, get_user_agent
from .exceptions import (
    AuthenticationError,
    ChallengeRequiredError,
    RateLimitError,
    SchemaChangedError,
)
from .ssr import extract_preloader

_CDN_JS_URL_RE = re.compile(
    r'https://static\.cdninstagram\.com/rsrc\.php/[^"\'\s<>]+\.js[^"\'\s<>]*'
)


def parse_graphql_json(raw: str) -> dict[str, Any]:
    """Strip Meta's anti-hijacking prefix and ensure the GraphQL payload is a JSON object."""
    cleaned = raw.strip()
    if cleaned.startswith("for (;;);"):
        cleaned = cleaned[len("for (;;);") :].strip()
    try:
        parsed = json.loads(cleaned)
    except Exception:
        raise SchemaChangedError(
            "GraphQL returned a non-JSON response (upstream schema or session issue)."
        ) from None
    if not isinstance(parsed, dict):
        raise SchemaChangedError(
            "GraphQL returned a non-object JSON payload (expected JSON object)."
        )
    return parsed


def check_graphql_errors(parsed: dict[str, Any]) -> None:
    """Raise typed circuit-breaker errors when GraphQL returns auth/challenge/rate-limit errors."""
    errs = parsed.get("errors")
    if not errs:
        return
    err0 = errs[0] if isinstance(errs, list) else errs
    if isinstance(err0, dict):
        code = err0.get("code")
        msg = str(err0.get("message") or err0.get("summary") or "")
    else:
        code = None
        msg = str(err0)
    low_msg = msg.lower()
    if code == 1675004 or "rate limit" in low_msg:
        raise RateLimitError(
            f"Threads GraphQL rate limit encountered (code={code}: {msg}); stopped immediately."
        )
    if any(w in low_msg for w in ("checkpoint", "challenge", "captcha", "verify")):
        raise ChallengeRequiredError(
            f"Threads GraphQL requested security verification (code={code}: {msg}); stopped immediately."
        )
    if code in (1357004, 1675007) or "login" in low_msg or "not logged in" in low_msg:
        raise AuthenticationError(
            f"Threads GraphQL rejected current session (code={code}: {msg})."
        )


def build_auth_graphql_headers(
    tokens: dict[str, str],
    session_map: dict[str, str],
    friendly_name: str,
    referer: str,
) -> dict[str, str]:
    return {
        "Accept": "*/*",
        "Accept-Language": get_accept_language(),
        "Content-Type": "application/x-www-form-urlencoded",
        "X-FB-LSD": tokens.get("lsd") or "",
        "X-CSRFToken": tokens.get("csrf") or session_map.get("csrftoken") or "",
        "X-IG-App-ID": IG_APP_ID,
        "X-FB-Friendly-Name": friendly_name,
        "X-ASBD-ID": ASBD_ID,
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
        "Origin": THREADS_ORIGIN,
        "Referer": referer,
    }


def build_auth_graphql_form(
    tokens: dict[str, str],
    session_map: dict[str, str],
    friendly_name: str,
    doc_id: str,
    variables: dict[str, Any],
) -> dict[str, str]:
    actor_id = tokens.get("actor_id") or session_map.get("ds_user_id") or "0"
    form: dict[str, str] = {
        "av": actor_id,
        "__user": actor_id,
        "__a": "1",
        "__req": "2",
        "lsd": tokens.get("lsd") or "",
        "fb_api_caller_class": "RelayModern",
        "fb_api_req_friendly_name": friendly_name,
        "variables": json.dumps(variables, separators=(",", ":")),
        "server_timestamps": "true",
        "doc_id": str(doc_id),
    }
    if tokens.get("fb_dtsg"):
        form["fb_dtsg"] = tokens["fb_dtsg"]
    if tokens.get("jazoest"):
        form["jazoest"] = tokens["jazoest"]
    if tokens.get("rev"):
        form["__rev"] = tokens["rev"]
    return form


def extract_cdn_js_urls(html: str, *, max_urls: int = 8) -> list[str]:
    """Extract unique static.cdninstagram.com/rsrc.php JS bundle URLs from SSR HTML."""
    seen: list[str] = []
    for raw_url in _CDN_JS_URL_RE.findall(html):
        clean_u = html_lib.unescape(raw_url)
        if clean_u not in seen:
            seen.append(clean_u)
        if len(seen) >= max_urls:
            break
    return seen


def discover_collection_pagination_query(
    html: str,
    *,
    preloader_prefix: str,
    query_prefix: str,
    connection_key: str,
    fallback_query_name: str,
    fetch_cdn_bundles: bool = True,
) -> tuple[str | None, str | None, dict[str, Any]]:
    """Dynamically resolve ``(friendly_name, doc_id, base_vars)`` for `/saved` or `/liked` pagination.

    1) Extracts SSR Relay preloader variables and queryID.
    2) Scans SSR HTML and anonymous public static CDN JS bundles (never sending session headers)
       for dedicated Pagination/Refetchable Relay operations, including Meta's
       ``__d("<Query>_threadsRelayOperation", ..., a.exports="<doc_id>")`` export pattern.
    """
    pre_qid, pre_vars = extract_preloader(html, preloader_prefix)
    base_vars: dict[str, Any] = dict(pre_vars) if isinstance(pre_vars, dict) else {}

    q_re = rf"({re.escape(query_prefix)}[A-Za-z0-9_]*(?:Pagination|Refetchable)[A-Za-z0-9_]*Query)"
    for pat in (
        rf'"{q_re}"[^}}]{{0,200}}"(?:id|queryID)":"(\d{{10,22}})"',
        rf'"(?:id|queryID)":"(\d{{10,22}})"[^}}]{{0,200}}"{q_re}"',
        rf'__d\("{q_re}_threadsRelayOperation"\s*,\s*\[\]\s*,\s*\(function\([^)]*\)\{{[^}}]*exports="(\d{{10,22}})"',
    ):
        m = re.search(pat, html)
        if m:
            g1, g2 = m.group(1), m.group(2)
            fname, qid = (g1, g2) if g2.isdigit() else (g2, g1)
            return fname, qid, base_vars

    if fetch_cdn_bundles:
        hint_word = "Liked" if "Liked" in query_prefix else "Saved"
        for js_u in extract_cdn_js_urls(html, max_urls=12):
            try:
                req = urllib.request.Request(js_u, headers={"User-Agent": get_user_agent()})
                with urllib.request.urlopen(req, timeout=8) as resp:
                    js_txt = resp.read().decode("utf-8", errors="ignore")
            except Exception:
                continue
            if hint_word not in js_txt and connection_key not in js_txt:
                continue
            m_js = (
                re.search(
                    rf'__d\("{q_re}_threadsRelayOperation"\s*,\s*\[\]\s*,\s*\(function\([^)]*\)\{{[^}}]*exports="(\d{{10,22}})"',
                    js_txt,
                )
                or re.search(
                    rf'id:"(\d{{10,22}})"[^}}]{{0,240}}name:"{q_re}"',
                    js_txt,
                )
                or re.search(
                    rf'name:"{q_re}"[^}}]{{0,240}}id:"(\d{{10,22}})"',
                    js_txt,
                )
            )
            if m_js:
                g1, g2 = m_js.group(1), m_js.group(2)
                fname, qid = (g1, g2) if g2.isdigit() else (g2, g1)
                return fname, qid, base_vars

    if pre_qid:
        return fallback_query_name, pre_qid, base_vars
    return None, None, base_vars


def discover_saved_pagination_query(
    html: str,
    *,
    fetch_cdn_bundles: bool = True,
) -> tuple[str | None, str | None, dict[str, Any]]:
    """Dynamically resolve ``(friendly_name, doc_id, base_vars)`` for `/saved` pagination."""
    return discover_collection_pagination_query(
        html,
        preloader_prefix="BarcelonaSavedPageViewerQueryRelayPreloader_",
        query_prefix="BarcelonaSaved",
        connection_key="saved_media",
        fallback_query_name="BarcelonaSavedPageViewerQuery",
        fetch_cdn_bundles=fetch_cdn_bundles,
    )


def discover_liked_pagination_query(
    html: str,
    *,
    fetch_cdn_bundles: bool = True,
) -> tuple[str | None, str | None, dict[str, Any]]:
    """Dynamically resolve ``(friendly_name, doc_id, base_vars)`` for `/liked` pagination."""
    return discover_collection_pagination_query(
        html,
        preloader_prefix="BarcelonaLikedPageViewerQueryRelayPreloader_",
        query_prefix="BarcelonaLiked",
        connection_key="liked_media",
        fallback_query_name="BarcelonaLikedPageViewerQuery",
        fetch_cdn_bundles=fetch_cdn_bundles,
    )
