"""Read-only HTTP and GraphQL client for Meta Threads (threads.com).

Public methods (`fetch_post`, `fetch_profile`, `fetch_replies`, `fetch_reposts`,
and `search(auth=False)`) operate 100% anonymously without reading any local
session file. Authenticated methods (`fetch_saved`, `search(auth=True)`) reuse
a local session via Chrome-aligned `curl_cffi` TLS fingerprinting and enforce
strict pacing and fail-closed circuit-breakers.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from .auth import load_session, session_to_request_map
from .config import get_session_path
from .constants import (
    ASBD_ID,
    AUTH_DEFAULT_PAGES,
    AUTH_MAX_PAGES_CAP,
    AUTH_MIN_DELAY,
    BOT_UA,
    DEFAULT_TIMEOUT,
    FALLBACK_DOC_IDS,
    IG_APP_ID,
    PUBLIC_DEFAULT_DELAY,
    SEC_CH_UA_BITNESS,
    SEC_CH_UA_MOBILE,
    THREADS_API_GRAPHQL_URL,
    THREADS_GRAPHQL_URL,
    THREADS_LIKED_URL,
    THREADS_ORIGIN,
    THREADS_SAVED_URL,
    get_accept_language,
    get_sec_ch_ua,
    get_sec_ch_ua_arch,
    get_sec_ch_ua_full_version_list,
    get_sec_ch_ua_platform,
    get_user_agent,
    pick_chrome_impersonate_target,
)
from .exceptions import (
    AuthenticationError,
    ChallengeRequiredError,
    DependencyError,
    InvalidInputError,
    NetworkError,
    NotFoundError,
    RateLimitError,
    ThreadsError,
)
from .graphql import (
    build_auth_graphql_form,
    build_auth_graphql_headers,
    check_graphql_errors,
    discover_liked_pagination_query,
    discover_saved_pagination_query,
    parse_graphql_json,
)
from .models import PageResult, PostDetail, ThreadGroup
from .parser import (
    extract_collection_from_html,
    extract_ld_post,
    extract_threads_from_html,
    filter_groups,
    find_media_connection,
    find_parent_posts,
    parse_media_connection,
    parse_search_graphql_edges,
    parse_thread_items_list,
    to_traditional_hint,
)
from .ssr import (
    check_auth_html_response,
    clean_threads_url,
    extract_auth_tokens_from_html,
    extract_canonical_from_html,
    extract_media_page_info,
    extract_preloader,
    extract_profile_base_vars,
)

try:
    from curl_cffi import requests as cffi_requests
except Exception:  # pragma: no cover
    cffi_requests = None  # type: ignore[assignment]


def _resolve_proxy(explicit_proxy: str = "") -> str:
    if explicit_proxy and explicit_proxy.strip():
        return explicit_proxy.strip()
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


def _make_doc_headers(ua: str) -> dict[str, str]:
    return {
        "User-Agent": ua,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": get_accept_language(),
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "none",
    }


class ThreadsClient:
    """Strictly read-only client for Meta Threads."""

    def __init__(
        self,
        *,
        session_path: Path | str | None = None,
        proxy: str = "",
        timeout: int = DEFAULT_TIMEOUT,
        allow_stdlib_tls: bool = False,
    ) -> None:
        self._session_path = (
            Path(session_path).expanduser()
            if session_path
            else get_session_path()
        )
        self._proxy = proxy
        self._timeout = max(5, int(timeout))
        self._allow_stdlib_tls = bool(allow_stdlib_tls)
        self._impersonate_target = pick_chrome_impersonate_target()

    @property
    def impersonate_target(self) -> str:
        return self._impersonate_target

    # ------------------------------------------------------------------
    # Zero-Login Public Transport
    # ------------------------------------------------------------------

    def _public_get_html(self, url: str, *, ua: str = BOT_UA) -> str:
        req = urllib.request.Request(url, headers=_make_doc_headers(ua))
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                return resp.read().decode("utf-8", errors="ignore")
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise NotFoundError(f"Threads resource not found (HTTP 404): {url}") from None
            if exc.code == 429:
                raise RateLimitError("Rate limited by Threads (HTTP 429).") from None
            raise NetworkError(f"Public request failed with HTTP {exc.code}.") from None
        except Exception as exc:
            raise NetworkError(f"Public request failed ({exc.__class__.__name__}).") from None

    def _public_get_html_with_anon_session(
        self, url: str
    ) -> tuple[str, str, str, str, str]:
        req = urllib.request.Request(url, headers=_make_doc_headers(get_user_agent()))
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                final_url = resp.geturl()
                body = resp.read().decode("utf-8", errors="ignore")
                set_cookies = resp.headers.get_all("Set-Cookie", []) or []
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise NotFoundError(f"Threads resource not found (HTTP 404): {url}") from None
            if exc.code == 429:
                raise RateLimitError("Rate limited by Threads (HTTP 429).") from None
            raise NetworkError(f"Public request failed with HTTP {exc.code}.") from None
        except Exception as exc:
            raise NetworkError(f"Public request failed ({exc.__class__.__name__}).") from None

        anon_cookies = "; ".join(h.split(";", 1)[0] for h in set_cookies)
        csrf = next(
            (
                h.split(";", 1)[0].split("=", 1)[1]
                for h in set_cookies
                if h.startswith("csrftoken=")
            ),
            "",
        )
        lsd_m = re.search(r'"LSD",\[\],\{"token":"([^"]+)"\}', body)
        lsd = lsd_m.group(1) if lsd_m else ""
        return body, final_url, lsd, csrf, anon_cookies

    def _public_graphql_post(
        self,
        endpoint: str,
        *,
        lsd: str,
        csrf: str,
        anon_cookies: str,
        friendly_name: str,
        doc_id: str,
        variables: dict[str, Any],
        referer: str,
    ) -> dict[str, Any]:
        headers = {
            "User-Agent": get_user_agent(),
            "Accept": "*/*",
            "Content-Type": "application/x-www-form-urlencoded",
            "X-FB-LSD": lsd,
            "X-CSRFToken": csrf,
            "X-IG-App-ID": IG_APP_ID,
            "X-FB-Friendly-Name": friendly_name,
            "X-ASBD-ID": ASBD_ID,
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Site": "same-origin",
            "Origin": THREADS_ORIGIN,
            "Referer": referer,
        }
        if anon_cookies:
            headers["Cookie"] = anon_cookies
        encoded = urllib.parse.urlencode(
            {
                "av": "0",
                "__user": "0",
                "__a": "1",
                "__req": "2",
                "lsd": lsd,
                "fb_api_req_friendly_name": friendly_name,
                "variables": json.dumps(variables),
                "server_timestamps": "true",
                "doc_id": doc_id,
            }
        ).encode("utf-8")
        req = urllib.request.Request(endpoint, data=encoded, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                raw = resp.read().decode("utf-8", errors="ignore")
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                raise RateLimitError("Rate limited by Threads GraphQL (HTTP 429).") from None
            raise NetworkError(f"GraphQL request failed with HTTP {exc.code}.") from None
        except Exception as exc:
            raise NetworkError(f"GraphQL request failed ({exc.__class__.__name__}).") from None
        return parse_graphql_json(raw)

    # ------------------------------------------------------------------
    # Authenticated Transport (`curl_cffi` Chrome TLS + Circuit-Breakers)
    # ------------------------------------------------------------------

    def _ensure_auth_transport(self) -> str:
        if cffi_requests is not None:
            return "curl_cffi"
        if self._allow_stdlib_tls:
            return "stdlib"
        raise DependencyError(
            "Authenticated requests require curl_cffi>=0.15.0 for Chrome TLS alignment. "
            "Install it via `pip install 'curl_cffi>=0.15.0'` or pass --allow-stdlib-tls."
        )

    def _auth_doc_headers(self) -> dict[str, str]:
        return {
            "User-Agent": get_user_agent(),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
            "Accept-Language": get_accept_language(),
            "Sec-CH-UA": get_sec_ch_ua(),
            "Sec-CH-UA-Mobile": SEC_CH_UA_MOBILE,
            "Sec-CH-UA-Platform": get_sec_ch_ua_platform(),
            "Sec-CH-UA-Arch": get_sec_ch_ua_arch(),
            "Sec-CH-UA-Bitness": SEC_CH_UA_BITNESS,
            "Sec-CH-UA-Full-Version-List": get_sec_ch_ua_full_version_list(),
            "Sec-Fetch-Dest": "document",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Site": "none",
            "Sec-Fetch-User": "?1",
            "Upgrade-Insecure-Requests": "1",
        }

    def _auth_get_html(
        self,
        url: str,
        session_map: dict[str, str],
        *,
        expect_logged_in: bool = True,
    ) -> tuple[str, str]:
        mode = self._ensure_auth_transport()
        headers = self._auth_doc_headers()
        proxy_url = _resolve_proxy(self._proxy)

        if mode == "curl_cffi":
            kwargs: dict[str, Any] = {
                "cookies": session_map,
                "headers": headers,
                "impersonate": self._impersonate_target,
                "timeout": self._timeout,
                "allow_redirects": True,
            }
            if proxy_url:
                kwargs["proxies"] = {"http": proxy_url, "https": proxy_url}
            try:
                resp = cffi_requests.get(url, **kwargs)
            except Exception as exc:
                raise NetworkError(
                    f"Authenticated page request failed ({exc.__class__.__name__})."
                ) from None
            status_code = int(resp.status_code)
            final_url = str(resp.url)
            body = resp.text
        else:
            hdrs = dict(headers)
            hdrs["Cookie"] = "; ".join(f"{k}={v}" for k, v in session_map.items())
            req = urllib.request.Request(url, headers=hdrs)
            try:
                with urllib.request.urlopen(req, timeout=self._timeout) as u_resp:
                    status_code = int(getattr(u_resp, "status", 200))
                    final_url = u_resp.geturl()
                    body = u_resp.read().decode("utf-8", errors="ignore")
            except urllib.error.HTTPError as exc:
                status_code = int(exc.code)
                final_url = url
                body = ""
            except Exception as exc:
                raise NetworkError(
                    f"Authenticated page request failed ({exc.__class__.__name__})."
                ) from None

        check_auth_html_response(
            status_code, final_url, body, expect_logged_in=expect_logged_in
        )
        return body, final_url

    def _auth_graphql_post(
        self,
        endpoint: str,
        session_map: dict[str, str],
        tokens: dict[str, str],
        friendly_name: str,
        doc_id: str,
        variables: dict[str, Any],
        *,
        referer: str,
    ) -> dict[str, Any]:
        mode = self._ensure_auth_transport()
        headers = build_auth_graphql_headers(tokens, session_map, friendly_name, referer)
        headers["User-Agent"] = get_user_agent()
        headers["Sec-CH-UA"] = get_sec_ch_ua()
        headers["Sec-CH-UA-Mobile"] = SEC_CH_UA_MOBILE
        headers["Sec-CH-UA-Platform"] = get_sec_ch_ua_platform()
        form_data = build_auth_graphql_form(tokens, session_map, friendly_name, doc_id, variables)
        encoded = urllib.parse.urlencode(form_data).encode("utf-8")
        proxy_url = _resolve_proxy(self._proxy)

        loc = ""
        if mode == "curl_cffi":
            kwargs: dict[str, Any] = {
                "cookies": session_map,
                "headers": headers,
                "data": encoded,
                "impersonate": self._impersonate_target,
                "timeout": self._timeout,
                "allow_redirects": False,
            }
            if proxy_url:
                kwargs["proxies"] = {"http": proxy_url, "https": proxy_url}
            try:
                resp = cffi_requests.post(endpoint, **kwargs)
            except Exception as exc:
                raise NetworkError(
                    f"Authenticated GraphQL request failed ({exc.__class__.__name__})."
                ) from None
            status_code = int(resp.status_code)
            raw = resp.text
            loc = str(resp.headers.get("location") or "")
        else:
            hdrs = dict(headers)
            hdrs["Cookie"] = "; ".join(f"{k}={v}" for k, v in session_map.items())
            req = urllib.request.Request(endpoint, data=encoded, headers=hdrs, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=self._timeout) as u_resp:
                    status_code = int(getattr(u_resp, "status", 200))
                    raw = u_resp.read().decode("utf-8", errors="ignore")
            except urllib.error.HTTPError as exc:
                status_code = int(exc.code)
                raw = ""
            except Exception as exc:
                raise NetworkError(
                    f"Authenticated GraphQL request failed ({exc.__class__.__name__})."
                ) from None

        if status_code in (301, 302, 303, 307, 308):
            loc_lower = loc.lower()
            if "/challenge" in loc_lower or "/checkpoint" in loc_lower:
                raise ChallengeRequiredError(
                    "GraphQL redirected to security challenge; stopped immediately."
                )
            raise AuthenticationError(
                "GraphQL redirected to login; current session may have expired."
            )
        if status_code in (401, 403):
            raise AuthenticationError(f"GraphQL authentication failed (HTTP {status_code}).")
        if status_code == 429:
            raise RateLimitError("GraphQL rate limit encountered (HTTP 429); stopped immediately.")
        if status_code >= 400:
            raise ThreadsError(f"GraphQL returned HTTP {status_code}.")

        parsed = parse_graphql_json(raw)
        check_graphql_errors(parsed)
        return parsed

    # ------------------------------------------------------------------
    # Public Read APIs (100% Zero-Login)
    # ------------------------------------------------------------------

    def fetch_post(self, target: str, *, comment_limit: int = 20) -> PostDetail:
        """Read a public post and its featured replies (zero-login)."""
        cleaned_target = target.strip()
        if not cleaned_target:
            raise InvalidInputError("Post target cannot be empty.")

        code_filter: str | None = None
        if re.match(r"^https?://", cleaned_target, flags=re.IGNORECASE):
            url = clean_threads_url(cleaned_target)
            m = re.search(r"/(?:post|t)/([A-Za-z0-9_-]+)", url)
            if m and "/share/" not in url:
                code_filter = m.group(1)
        elif "/" in cleaned_target:
            if re.match(r"^(?:www\.)?threads\.(?:com|net)/", cleaned_target, flags=re.IGNORECASE):
                url = clean_threads_url("https://" + cleaned_target)
                m = re.search(r"/(?:post|t)/([A-Za-z0-9_-]+)", url)
                if m and "/share/" not in url:
                    code_filter = m.group(1)
            else:
                parts = [p for p in cleaned_target.split("?", 1)[0].split("/") if p and p != "post"]
                if parts and parts[0].lower() == "share" and len(parts) >= 2:
                    m_sc = re.match(r"^([A-Za-z0-9_-]+)", parts[1])
                    sc = m_sc.group(1) if m_sc else parts[1]
                    url = f"{THREADS_ORIGIN}/share/{urllib.parse.quote(sc)}"
                else:
                    handle = parts[0].lstrip("@")
                    m_pc = re.match(r"^([A-Za-z0-9_-]+)", parts[-1])
                    code_filter = m_pc.group(1) if m_pc else parts[-1]
                    url = (
                        f"{THREADS_ORIGIN}/@{urllib.parse.quote(handle)}"
                        f"/post/{urllib.parse.quote(code_filter)}"
                    )
        else:
            m_tc = re.match(r"^([A-Za-z0-9_-]+)", cleaned_target)
            code_filter = m_tc.group(1) if m_tc else cleaned_target
            url = f"{THREADS_ORIGIN}/t/{urllib.parse.quote(code_filter)}"

        is_share = "/share/" in url
        final_url = url
        html = ""
        try:
            req = urllib.request.Request(url, headers=_make_doc_headers(BOT_UA))
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                final_url = resp.geturl()
                html = resp.read().decode("utf-8", errors="ignore")
        except Exception:
            if not is_share:
                raise NetworkError(f"Failed to fetch post URL: {url}") from None

        if is_share and "/post/" not in final_url and "/t/" not in final_url:
            canon = extract_canonical_from_html(html) if html else ""
            if canon:
                final_url = canon
            else:
                c_html, c_final, _, _, _ = self._public_get_html_with_anon_session(url)
                if "/post/" in c_final or "/t/" in c_final:
                    final_url = c_final
                else:
                    final_url = extract_canonical_from_html(c_html) or c_final
                if not html:
                    html = c_html

        clean_final = clean_threads_url(final_url) if final_url else url
        if not code_filter:
            m_final = re.search(r"/(?:post|t)/([A-Za-z0-9_-]+)", clean_final)
            if m_final and "/share/" not in clean_final:
                code_filter = m_final.group(1)

        need_clean_refetch = (
            clean_final != url
            and ("/post/" in clean_final or "/t/" in clean_final)
            and ("?" in final_url or "#" in final_url or extract_ld_post(html) is None)
        )
        if need_clean_refetch:
            html = self._public_get_html(clean_final, ua=BOT_UA)
            if not code_filter:
                m_c = re.search(r"/(?:post|t)/([A-Za-z0-9_-]+)", clean_final)
                if m_c:
                    code_filter = m_c.group(1)

        groups = extract_threads_from_html(html)
        ld_detail = extract_ld_post(html)
        if ld_detail is not None:
            target_code = ld_detail.post.code or (code_filter or "")
            ld_detail.parent_posts = find_parent_posts(groups, target_code)
            if comment_limit >= 0:
                ld_detail.comments = ld_detail.comments[:comment_limit]
            return ld_detail

        if code_filter:
            for grp in groups:
                for idx, item in enumerate(grp.items):
                    if item.code == code_filter:
                        return PostDetail(
                            post=item,
                            parent_posts=grp.items[:idx],
                            comments=[],
                        )
        if groups and groups[0].items:
            return PostDetail(post=groups[0].items[0], parent_posts=[], comments=[])
        raise NotFoundError(f"Could not extract public post for target: {target}")

    def fetch_profile_tab(
        self,
        username: str,
        *,
        tab: str = "threads",
        limit: int = 10,
        max_pages: int = 20,
        filter_keywords: list[str] | None = None,
        delay: float = PUBLIC_DEFAULT_DELAY,
        paginate: bool = False,
    ) -> PageResult:
        """Read public profile threads, replies, or reposts (zero-login)."""
        handle = username.lstrip("@").strip()
        if not handle:
            raise InvalidInputError("Username cannot be empty.")

        if tab == "threads" and not paginate and limit <= 10 and not filter_keywords:
            url = f"{THREADS_ORIGIN}/@{urllib.parse.quote(handle)}"
            html = self._public_get_html(url, ua=BOT_UA)
            groups = extract_threads_from_html(html)
            if groups:
                return PageResult(groups=groups[:limit] if limit > 0 else groups)

        profile_url = f"{THREADS_ORIGIN}/@{urllib.parse.quote(handle)}"
        html, _, lsd, csrf, cookies = self._public_get_html_with_anon_session(profile_url)
        base_vars = extract_profile_base_vars(html)

        if tab in ("replies", "reposts"):
            tab_url = f"{profile_url}/{tab}"
            rhtml, _, rlsd, rcsrf, rcookies = self._public_get_html_with_anon_session(tab_url)
            lsd = rlsd or lsd
            csrf = rcsrf or csrf
            cookies = rcookies or cookies
            base_vars.update(extract_profile_base_vars(rhtml))
            friendly_name = (
                "BarcelonaProfileRepliesTabRefetchableDirectQuery"
                if tab == "replies"
                else "BarcelonaProfileRepostsTabDirectQuery"
            )
            doc_id = FALLBACK_DOC_IDS[friendly_name]
            referer = tab_url
            pre_html = rhtml
        else:
            friendly_name = "BarcelonaProfileThreadsTabRefetchableDirectQuery"
            doc_id = FALLBACK_DOC_IDS[friendly_name]
            referer = profile_url
            pre_html = html

        dyn_m = re.search(
            r'"'
            + re.escape(friendly_name)
            + r'".*?"id":"(\d+)"|"id":"(\d+)","metadata":\{\},"name":"'
            + re.escape(friendly_name)
            + r'"',
            pre_html,
        )
        if dyn_m:
            doc_id = dyn_m.group(1) or dyn_m.group(2)

        pre_prefix = {
            "threads": "BarcelonaProfileThreadsTabDirectQuery",
            "replies": "BarcelonaProfileRepliesTabDirectQuery",
            "reposts": "BarcelonaProfileRepostsTabDirectQuery",
        }.get(tab, "BarcelonaProfileThreadsTabDirectQuery")
        pre_qid, pre_vars = extract_preloader(pre_html, pre_prefix)
        if pre_qid and pre_vars:
            friendly_name = pre_prefix
            doc_id = pre_qid
            base_vars = dict(pre_vars)

        results: list[ThreadGroup] = []
        seen_sigs: set[str] = set()
        warnings: list[str] = []

        def _add(grp: ThreadGroup) -> None:
            if not grp.items:
                return
            sig = "|".join(x.code for x in grp.items)
            if sig in seen_sigs:
                return
            seen_sigs.add(sig)
            if filter_keywords:
                combined = "\n".join(x.text for x in grp.items).lower()
                if not any(kw.lower() in combined for kw in filter_keywords):
                    return
            results.append(grp)

        for grp in extract_threads_from_html(pre_html):
            _add(grp)
            if limit > 0 and len(results) >= limit:
                return PageResult(groups=results[:limit], warnings=warnings)

        pinfo0 = extract_media_page_info(pre_html)
        cursor: str | None = pinfo0.get("end_cursor")
        has_next = bool(pinfo0.get("has_next_page", True)) if pinfo0 else True
        if not base_vars.get("userID") or not lsd or not has_next:
            return PageResult(
                groups=results[:limit] if limit > 0 else results,
                next_cursor=cursor,
                has_next_page=has_next,
                warnings=warnings,
            )

        for page in range(1, max_pages + 1):
            if page > 1 or cursor:
                time.sleep(max(0.2, delay))
            v = dict(base_vars)
            v["first"] = 25
            v["allow_page_info_for_lox_user"] = True
            v["after"] = cursor
            v["before"] = None
            v["last"] = None

            try:
                res = self._public_graphql_post(
                    THREADS_API_GRAPHQL_URL,
                    lsd=lsd,
                    csrf=csrf,
                    anon_cookies=cookies,
                    friendly_name=friendly_name,
                    doc_id=doc_id,
                    variables=v,
                    referer=referer,
                )
            except ThreadsError as exc:
                warnings.append(f"Stopped at page {page}: {exc}")
                break

            if res.get("errors"):
                err0 = res["errors"][0] if isinstance(res["errors"], list) else res["errors"]
                code = err0.get("code") if isinstance(err0, dict) else None
                msg = (err0.get("message") if isinstance(err0, dict) else str(err0)) or ""
                warnings.append(f"GraphQL error at page {page} (code={code}: {msg})")
                break

            mdata = (res.get("data") or {}).get("mediaData") or {}
            edges = mdata.get("edges") or []
            pinfo = mdata.get("page_info") or {}
            for edge in edges:
                if not isinstance(edge, dict):
                    continue
                node = edge.get("node") or {}
                items = parse_thread_items_list(node.get("thread_items") or [])
                if items:
                    _add(ThreadGroup(items=items))
                if limit > 0 and len(results) >= limit:
                    return PageResult(
                        groups=results[:limit],
                        next_cursor=pinfo.get("end_cursor"),
                        has_next_page=bool(pinfo.get("has_next_page")),
                        warnings=warnings,
                    )

            end_cursor = pinfo.get("end_cursor")
            has_next = bool(pinfo.get("has_next_page"))
            if not has_next or not end_cursor or not edges:
                cursor = end_cursor
                break
            cursor = end_cursor

        return PageResult(
            groups=results[:limit] if limit > 0 else results,
            next_cursor=cursor,
            has_next_page=has_next,
            warnings=warnings,
        )

    def _search_once_public(self, query: str, *, recent: bool = False) -> tuple[list[ThreadGroup], str]:
        search_url = (
            f"{THREADS_ORIGIN}/search?q={urllib.parse.quote(query)}&serp_type=default"
            + ("&filter=recent" if recent else "")
        )
        html, _, lsd, csrf, cookies = self._public_get_html_with_anon_session(search_url)
        groups = extract_threads_from_html(html)
        if groups:
            return groups, "ssr"
        if '"searchResults":{' in html and '"edges":[]' in html:
            return [], "ssr_empty"

        qid, svars = extract_preloader(html, "BarcelonaSearchResultsQueryRelayPreloader_")
        if not qid:
            qid = FALLBACK_DOC_IDS["BarcelonaSearchResultsQuery"]
        if not svars or not lsd:
            return [], "no_preloader"

        svars = dict(svars)
        svars["query"] = query
        if recent:
            svars["recent"] = 1
        res = self._public_graphql_post(
            THREADS_GRAPHQL_URL,
            lsd=lsd,
            csrf=csrf,
            anon_cookies=cookies,
            friendly_name="BarcelonaSearchResultsQuery",
            doc_id=qid,
            variables=svars,
            referer=search_url,
        )
        return parse_search_graphql_edges(res), "graphql"

    def search(
        self,
        query: str,
        *,
        recent: bool = False,
        limit: int = 15,
        filter_keywords: list[str] | None = None,
        auto_fallback: bool = True,
        auth: bool = False,
        delay: float = AUTH_MIN_DELAY,
    ) -> PageResult:
        """Search Threads posts (zero-login default; pass auth=True for opt-in session reuse)."""
        q = query.strip()
        if not q:
            raise InvalidInputError("Search query cannot be empty.")

        warnings: list[str] = []
        if auth:
            session_data = load_session(self._session_path)
            session_map = session_to_request_map(session_data)
            search_url = (
                f"{THREADS_ORIGIN}/search?q={urllib.parse.quote(q)}&serp_type=default"
                + ("&filter=recent" if recent else "")
            )
            html, _ = self._auth_get_html(search_url, session_map, expect_logged_in=True)
            groups = extract_threads_from_html(html)
            if not groups and not ('"searchResults":{' in html and '"edges":[]' in html):
                qid, svars = extract_preloader(html, "BarcelonaSearchResultsQueryRelayPreloader_")
                tokens = extract_auth_tokens_from_html(html, session_map)
                if qid and svars and tokens.get("lsd"):
                    time.sleep(max(AUTH_MIN_DELAY, delay))
                    svars = dict(svars)
                    svars["query"] = q
                    if recent:
                        svars["recent"] = 1
                    res = self._auth_graphql_post(
                        THREADS_GRAPHQL_URL,
                        session_map,
                        tokens,
                        "BarcelonaSearchResultsQuery",
                        qid,
                        svars,
                        referer=search_url,
                    )
                    groups = parse_search_graphql_edges(res)
            if filter_keywords and groups:
                groups = filter_groups(groups, filter_keywords, require_all=False)
            return PageResult(
                groups=groups[:limit] if limit > 0 else groups,
                warnings=warnings,
            )

        # Zero-login default path
        groups, _ = self._search_once_public(q, recent=recent)
        if not groups and auto_fallback:
            trad_q = to_traditional_hint(q)
            if trad_q != q:
                time.sleep(0.4)
                groups, _ = self._search_once_public(trad_q, recent=recent)
                if groups:
                    warnings.append(
                        f"Query '{q}' missed logged-out index; matched {len(groups)} via '{trad_q}'."
                    )

        if not groups and auto_fallback:
            query_tokens = [t for t in re.split(r"\s+", q) if t]
            sub_terms: list[str] = []
            primaries: list[str] = []
            if len(query_tokens) >= 2:
                primary = max(query_tokens, key=len)
                sub_terms = [t for t in query_tokens if t != primary]
                primaries = [primary]
                tp = to_traditional_hint(primary)
                if tp != primary:
                    primaries.append(tp)
            else:
                m_side = re.match(r"^([A-Za-z0-9]+端)(.{2,})$", q)
                if m_side:
                    prefix, core = m_side.group(1), m_side.group(2)
                    sub_terms = [prefix]
                    primaries = [core]
                    tc = to_traditional_hint(core)
                    if tc != core:
                        primaries.append(tc)

            for cand in primaries:
                time.sleep(0.4)
                base_groups, _ = self._search_once_public(cand, recent=recent)
                if base_groups:
                    filtered = filter_groups(base_groups, sub_terms, require_all=True)
                    if filtered:
                        warnings.append(
                            f"Fell back to '{cand}' and locally filtered {len(filtered)} matches."
                        )
                        groups = filtered
                    else:
                        warnings.append(
                            f"Primary term '{cand}' returned {len(base_groups)} posts but none matched {sub_terms}."
                        )
                    break

        if filter_keywords and groups:
            groups = filter_groups(groups, filter_keywords, require_all=False)
        return PageResult(
            groups=groups[:limit] if limit > 0 else groups,
            warnings=warnings,
        )

    # ------------------------------------------------------------------
    # Opt-In Authenticated Personal Collections (`/saved` & `/liked`)
    # ------------------------------------------------------------------

    def _fetch_personal_collection(
        self,
        *,
        page_url: str,
        connection_key: str,
        discover_fn: Any,
        limit: int = 15,
        pages: int = AUTH_DEFAULT_PAGES,
        delay: float = AUTH_MIN_DELAY,
        stop_codes: set[str] | None = None,
    ) -> PageResult:
        """Shared strictly read-only fetcher for `/saved` and `/liked` collections."""
        session_data = load_session(self._session_path)
        session_map = session_to_request_map(session_data)

        warnings: list[str] = []
        eff_delay = delay
        if eff_delay < AUTH_MIN_DELAY:
            warnings.append(
                f"Authenticated minimum pacing is {AUTH_MIN_DELAY}s; adjusted --delay to {AUTH_MIN_DELAY}s."
            )
            eff_delay = AUTH_MIN_DELAY

        eff_pages = max(1, pages)
        if eff_pages > AUTH_MAX_PAGES_CAP:
            warnings.append(
                f"Maximum authenticated pages per run is {AUTH_MAX_PAGES_CAP}; clamped."
            )
            eff_pages = AUTH_MAX_PAGES_CAP

        html, _ = self._auth_get_html(page_url, session_map, expect_logged_in=True)
        ssr_groups, pinfo = extract_collection_from_html(html, connection_key=connection_key)

        results: list[ThreadGroup] = []
        seen_sigs: set[str] = set()
        early_stopped = False

        def _append(grp: ThreadGroup) -> bool:
            if not grp.items:
                return False
            sig = "|".join(x.code for x in grp.items)
            if sig in seen_sigs:
                return False
            seen_sigs.add(sig)
            results.append(grp)
            return True

        for grp in ssr_groups:
            lead_code = grp.items[0].code if grp.items else ""
            if stop_codes and lead_code and lead_code in stop_codes:
                early_stopped = True
                break
            _append(grp)
            if limit > 0 and len(results) >= limit:
                return PageResult(
                    groups=results[:limit],
                    next_cursor=pinfo.get("end_cursor"),
                    has_next_page=bool(pinfo.get("has_next_page")),
                    early_stopped=early_stopped,
                    warnings=warnings,
                )

        cursor: str | None = pinfo.get("end_cursor")
        has_next = bool(pinfo.get("has_next_page"))
        if early_stopped or eff_pages <= 1 or not has_next or not cursor:
            return PageResult(
                groups=results[:limit] if limit > 0 else results,
                next_cursor=cursor,
                has_next_page=has_next,
                early_stopped=early_stopped,
                warnings=warnings,
            )

        tokens = extract_auth_tokens_from_html(html, session_map)
        friendly_name, doc_id, base_vars = discover_fn(html)
        if not friendly_name or not doc_id or not tokens.get("lsd"):
            warnings.append(
                f"Could not resolve {connection_key} pagination query from SSR; returned {len(results)} SSR items."
            )
            return PageResult(
                groups=results[:limit] if limit > 0 else results,
                next_cursor=cursor,
                has_next_page=has_next,
                early_stopped=early_stopped,
                warnings=warnings,
            )

        for page_idx in range(2, eff_pages + 1):
            time.sleep(eff_delay)
            v = dict(base_vars)
            v["after"] = cursor
            v["before"] = None
            v["first"] = 15
            v["last"] = None
            try:
                res = self._auth_graphql_post(
                    THREADS_GRAPHQL_URL,
                    session_map,
                    tokens,
                    friendly_name,
                    doc_id,
                    v,
                    referer=page_url,
                )
            except (RateLimitError, ChallengeRequiredError, AuthenticationError, ThreadsError) as exc:
                warnings.append(
                    f"Circuit-breaker triggered on page {page_idx} ({exc}); kept {len(results)} items."
                )
                break

            conn = find_media_connection(res.get("data") or {}, connection_key=connection_key)
            if conn is None:
                warnings.append(
                    f"Page {page_idx} returned no {connection_key} connection; kept {len(results)} items."
                )
                break

            page_groups, next_pinfo = parse_media_connection(conn)
            added = 0
            for grp in page_groups:
                lead_code = grp.items[0].code if grp.items else ""
                if stop_codes and lead_code and lead_code in stop_codes:
                    early_stopped = True
                    break
                if _append(grp):
                    added += 1
                if limit > 0 and len(results) >= limit:
                    return PageResult(
                        groups=results[:limit],
                        next_cursor=next_pinfo.get("end_cursor"),
                        has_next_page=bool(next_pinfo.get("has_next_page")),
                        early_stopped=early_stopped,
                        warnings=warnings,
                    )

            next_cursor = next_pinfo.get("end_cursor")
            has_next = bool(next_pinfo.get("has_next_page"))
            if early_stopped or added == 0 or not has_next or not next_cursor or next_cursor == cursor:
                cursor = next_cursor
                break
            cursor = next_cursor

        return PageResult(
            groups=results[:limit] if limit > 0 else results,
            next_cursor=cursor,
            has_next_page=has_next,
            early_stopped=early_stopped,
            warnings=warnings,
        )

    def fetch_saved(
        self,
        *,
        limit: int = 15,
        pages: int = AUTH_DEFAULT_PAGES,
        delay: float = AUTH_MIN_DELAY,
        stop_codes: set[str] | None = None,
    ) -> PageResult:
        """Read the authenticated user's personal `/saved` collection (strictly read-only)."""
        return self._fetch_personal_collection(
            page_url=THREADS_SAVED_URL,
            connection_key="saved_media",
            discover_fn=discover_saved_pagination_query,
            limit=limit,
            pages=pages,
            delay=delay,
            stop_codes=stop_codes,
        )

    def fetch_liked(
        self,
        *,
        limit: int = 15,
        pages: int = AUTH_DEFAULT_PAGES,
        delay: float = AUTH_MIN_DELAY,
        stop_codes: set[str] | None = None,
    ) -> PageResult:
        """Read the authenticated user's personal `/liked` collection (strictly read-only)."""
        return self._fetch_personal_collection(
            page_url=THREADS_LIKED_URL,
            connection_key="liked_media",
            discover_fn=discover_liked_pagination_query,
            limit=limit,
            pages=pages,
            delay=delay,
            stop_codes=stop_codes,
        )
