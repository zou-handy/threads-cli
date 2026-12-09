"""SSR HTML extraction and authenticated response circuit-breakers for threads-cli."""

from __future__ import annotations

import html as html_lib
import json
import re
import urllib.parse
from typing import Any

from .exceptions import (
    AuthenticationError,
    ChallengeRequiredError,
    RateLimitError,
    ThreadsError,
)


def clean_threads_url(raw_url: str) -> str:
    """Normalize Threads URL, trim glued trailing text, and strip tracking/login-wall query params."""
    u = raw_url.strip()
    m_glued = re.match(
        r"^(https?://(?:www\.)?threads\.(?:com|net)/(?:share|t|@[A-Za-z0-9._-]+/post)/[A-Za-z0-9_-]+(?:\?[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*)?)",
        u,
        flags=re.IGNORECASE,
    )
    if m_glued:
        u = m_glued.group(1)
    parts = urllib.parse.urlsplit(u)
    scheme = (parts.scheme or "https").lower()
    netloc = parts.netloc.lower().replace("threads.net", "threads.com")
    if netloc == "threads.com":
        netloc = "www.threads.com"
    clean_path = parts.path.rstrip("/") or "/"
    return urllib.parse.urlunsplit((scheme, netloc, clean_path, "", ""))


def extract_canonical_from_html(html: str) -> str:
    """Extract canonical or og:url post permalink from SSR HTML."""
    for pat in (
        r'<link[^>]+rel=["\']canonical["\'][^>]+href=["\']([^"\']+)["\']',
        r'<link[^>]+href=["\']([^"\']+)["\'][^>]+rel=["\']canonical["\']',
        r'<meta[^>]+property=["\']og:url["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:url["\']',
    ):
        m = re.search(pat, html, flags=re.IGNORECASE)
        if m:
            cand = html_lib.unescape(m.group(1)).strip()
            if "/post/" in cand or "/t/" in cand:
                return cand
    return ""


def extract_preloader(html: str, preloader_prefix: str) -> tuple[str | None, dict[str, Any] | None]:
    """Extract dynamic (queryID, variables) from SSR Relay expectedPreloaders."""
    pattern = (
        r'"preloaderID"\s*:\s*"adp_'
        + re.escape(preloader_prefix)
        + r'[^"]*"\s*,\s*"queryID"\s*:\s*"(\d+)"\s*,\s*"variables"\s*:\s*'
    )
    m = re.search(pattern, html)
    if m:
        qid = m.group(1)
        try:
            vars_dict, _ = json.JSONDecoder().raw_decode(html, m.end())
            if isinstance(vars_dict, dict):
                return qid, vars_dict
        except Exception:
            pass
    return None, None


def extract_profile_base_vars(html: str) -> dict[str, Any]:
    """Extract userID and Relay provider variables from profile SSR HTML."""
    decoder = json.JSONDecoder()
    best_vars: dict[str, Any] = {}
    for m in re.finditer(r'"variables":\{', html):
        try:
            d, _ = decoder.raw_decode(html, m.end() - 1)
        except Exception:
            continue
        if isinstance(d, dict) and (
            "allow_page_info_for_lox_user" in d or (d.get("userID") and len(d) > 15)
        ):
            best_vars.update(d)
    if "userID" not in best_vars:
        uid_m = re.search(r'"user_id":"(\d+)"|"pk":"(\d+)","username":', html)
        if uid_m:
            best_vars["userID"] = uid_m.group(1) or uid_m.group(2)
    return best_vars


def extract_media_page_info(html: str) -> dict[str, Any]:
    """Extract mediaData.page_info (end_cursor, has_next_page) from SSR data-sjs blocks."""
    for s in re.findall(r"<script[^>]*data-sjs[^>]*>(.*?)</script>", html, flags=re.DOTALL):
        if '"mediaData"' not in s or '"page_info"' not in s:
            continue
        try:
            data = json.loads(s)
        except Exception:
            continue
        stack: list[Any] = [data]
        while stack:
            cur = stack.pop()
            if isinstance(cur, dict):
                md = cur.get("mediaData")
                if isinstance(md, dict) and isinstance(md.get("page_info"), dict):
                    return md["page_info"]
                stack.extend(cur.values())
            elif isinstance(cur, list):
                stack.extend(cur)
    return {}


def extract_current_user_data(html: str) -> dict[str, Any]:
    """Parse CurrentUserInitialData object from Threads SSR HTML."""
    m = re.search(r'"CurrentUserInitialData"\s*,\s*\[\]\s*,\s*(\{[^}]+\})', html)
    if not m:
        return {}
    try:
        obj = json.loads(m.group(1))
        return obj if isinstance(obj, dict) else {}
    except Exception:
        return {}


def extract_logged_in_actor_id(cu_info: dict[str, Any]) -> str:
    """Resolve authenticated actor ID, prioritizing Threads' NON_FACEBOOK_USER_ID."""
    for key in ("NON_FACEBOOK_USER_ID", "USER_ID", "ACCOUNT_ID"):
        val = str(cu_info.get(key) or "").strip()
        if val and val != "0":
            return val
    return ""


def extract_auth_tokens_from_html(html: str, session_map: dict[str, str]) -> dict[str, str]:
    """Extract dynamic LSD, fb_dtsg, actor_id, jazoest, and server revision from SSR HTML."""
    lsd_m = re.search(r'"LSD"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"\s*\}', html)
    dtsg_m = re.search(
        r'"DTSGInitialData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"', html
    ) or re.search(r'"DTSGInitData"\s*,\s*\[\]\s*,\s*\{\s*"token"\s*:\s*"([^"]+)"', html)
    cu = extract_current_user_data(html)
    actor_id = (
        extract_logged_in_actor_id(cu)
        or str(session_map.get("ds_user_id") or "").strip()
    )
    lsd = lsd_m.group(1) if lsd_m else ""
    fb_dtsg = dtsg_m.group(1) if dtsg_m else ""
    seed = fb_dtsg or lsd
    jazoest = ("2" + str(sum(ord(c) for c in seed))) if seed else ""
    rev_m = re.search(r'"(?:server_revision|__spin_r)":(\d+)', html)
    return {
        "lsd": lsd,
        "fb_dtsg": fb_dtsg,
        "actor_id": actor_id,
        "csrf": str(session_map.get("csrftoken") or ""),
        "jazoest": jazoest,
        "rev": rev_m.group(1) if rev_m else "",
    }


def check_auth_html_response(
    status_code: int,
    final_url: str,
    html: str,
    *,
    expect_logged_in: bool = True,
) -> dict[str, Any]:
    """Hard circuit-breaker for authenticated HTML responses (fail closed, never bypass)."""
    if status_code in (401, 403):
        raise AuthenticationError(
            f"Session rejected or expired (HTTP {status_code}). "
            "Export a fresh web session and run `threads auth import`."
        )
    if status_code == 429:
        raise RateLimitError("Rate limited by Threads (HTTP 429); aborted immediately.")
    if status_code >= 400:
        raise ThreadsError(f"Threads request failed with HTTP {status_code}.")

    path_lower = urllib.parse.urlsplit(final_url).path.lower()
    if "/login" in path_lower or "/accounts/login" in path_lower:
        raise AuthenticationError(
            "Redirected to login page; stored session is expired or invalid."
        )
    if any(
        seg in path_lower
        for seg in ("/challenge", "/checkpoint", "/two_factor", "/suspended")
    ):
        raise ChallengeRequiredError(
            f"Security challenge/checkpoint triggered ({path_lower}); "
            "stopped immediately without attempting bypass."
        )

    # Strip script/style blocks so static JS module references (e.g. RecaptchaV2) do not false-positive
    visible = re.sub(r"<(script|style)\b[^>]*>.*?</\1>", " ", html, flags=re.I | re.S)
    visible_text = re.sub(r"<[^>]+>", " ", visible)
    if re.search(
        r"(confirm you(?:'|’)?re human|complete the security check|verify your account|please solve this puzzle|security challenge)",
        visible_text,
        re.I,
    ):
        raise ChallengeRequiredError(
            "Human-verification or security challenge interstitial detected; "
            "stopped immediately without attempting bypass."
        )

    cu_info = extract_current_user_data(html)
    actor_id = extract_logged_in_actor_id(cu_info)
    is_threads_logged_in = (
        bool(actor_id)
        or (cu_info.get("IS_THREADS_USER") is True)
        or bool(
            re.search(
                r'"__relay_internal__pv__BarcelonaIsLoggedInrelayprovider"\s*:\s*true',
                html,
            )
        )
    )
    if expect_logged_in and not is_threads_logged_in:
        raise AuthenticationError(
            "Server returned a logged-out view (no authenticated Threads identity); aborted."
        )
    return cu_info
