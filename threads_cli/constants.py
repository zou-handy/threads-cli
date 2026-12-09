"""Shared constants and dynamic Chrome TLS/UA synchronization for threads-cli."""

from __future__ import annotations

import os
import re
import sys

THREADS_ORIGIN = "https://www.threads.com"
THREADS_SAVED_URL = f"{THREADS_ORIGIN}/saved"
THREADS_LIKED_URL = f"{THREADS_ORIGIN}/liked"
THREADS_GRAPHQL_URL = f"{THREADS_ORIGIN}/graphql/query"
THREADS_API_GRAPHQL_URL = f"{THREADS_ORIGIN}/api/graphql"

IG_APP_ID = "238260118697367"
ASBD_ID = "129477"

BOT_UA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"

AUTH_MIN_DELAY = 1.5
AUTH_DEFAULT_PAGES = 3
AUTH_MAX_PAGES_CAP = 10
PUBLIC_DEFAULT_DELAY = 1.2
DEFAULT_TIMEOUT = 20

REQUIRED_SESSION_KEYS: tuple[str, ...] = ("sessionid", "csrftoken")
RECOMMENDED_SESSION_KEYS: tuple[str, ...] = (
    "sessionid",
    "csrftoken",
    "ds_user_id",
    "ig_did",
    "mid",
    "rur",
)

# Public logged-out Relay fallback doc_ids (used only if dynamic SSR extraction misses)
FALLBACK_DOC_IDS: dict[str, str] = {
    "BarcelonaProfileThreadsTabRefetchableDirectQuery": "28482049761467913",
    "BarcelonaProfileRepliesTabRefetchableDirectQuery": "28915238011432102",
    "BarcelonaProfileRepostsTabDirectQuery": "29266177883018367",
    "BarcelonaSearchResultsQuery": "30047928221462086",
}

_CHROME_CANDIDATES: tuple[str, ...] = (
    "chrome136",
    "chrome133a",
    "chrome131",
    "chrome124",
    "chrome",
)

_DEFAULT_CHROME_VERSION = "136"
_chrome_version = _DEFAULT_CHROME_VERSION
_impersonate_target = "chrome"


def sync_chrome_version(impersonate_target: str) -> str:
    """Sync User-Agent and Sec-CH-UA headers with the chosen curl_cffi target."""
    global _chrome_version, _impersonate_target
    _impersonate_target = impersonate_target
    match = re.search(r"(\d+)", impersonate_target)
    if match:
        _chrome_version = match.group(1)
    else:
        _chrome_version = _DEFAULT_CHROME_VERSION
    return _chrome_version


def get_chrome_version() -> str:
    return _chrome_version


def get_impersonate_target() -> str:
    return _impersonate_target


def pick_chrome_impersonate_target() -> str:
    """Select the newest Chrome impersonation profile supported by curl_cffi."""
    try:
        from curl_cffi.requests import BrowserType

        available = {member.value for member in BrowserType}
        for candidate in _CHROME_CANDIDATES:
            if candidate in available:
                sync_chrome_version(candidate)
                return candidate
    except Exception:
        pass
    sync_chrome_version("chrome")
    return "chrome"


def get_user_agent() -> str:
    if sys.platform == "darwin":
        platform = "Macintosh; Intel Mac OS X 10_15_7"
    elif sys.platform.startswith("win"):
        platform = "Windows NT 10.0; Win64; x64"
    else:
        platform = "X11; Linux x86_64"
    return (
        f"Mozilla/5.0 ({platform}) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        f"Chrome/{_chrome_version}.0.0.0 Safari/537.36"
    )


def get_sec_ch_ua() -> str:
    return (
        f'"Chromium";v="{_chrome_version}", '
        '"Not(A:Brand";v="99", '
        f'"Google Chrome";v="{_chrome_version}"'
    )


def get_sec_ch_ua_full_version_list() -> str:
    return (
        f'"Google Chrome";v="{_chrome_version}.0.0.0", '
        f'"Chromium";v="{_chrome_version}.0.0.0", '
        '"Not.A/Brand";v="99.0.0.0"'
    )


def get_sec_ch_ua_platform() -> str:
    if sys.platform == "darwin":
        return '"macOS"'
    if sys.platform.startswith("win"):
        return '"Windows"'
    return '"Linux"'


def get_sec_ch_ua_arch() -> str:
    machine = (os.uname().machine if hasattr(os, "uname") else "").lower()
    if "arm" in machine or "aarch" in machine:
        return '"arm"'
    if "86" in machine or "amd64" in machine or "x64" in machine:
        return '"x86"'
    return '""'


def _get_locale_tag() -> str:
    raw = (
        os.environ.get("LC_ALL")
        or os.environ.get("LC_MESSAGES")
        or os.environ.get("LANG")
        or "en_US.UTF-8"
    )
    tag = raw.split(".", 1)[0].replace("_", "-")
    if not tag or tag.upper() in ("C", "POSIX"):
        return "en-US"
    return tag


def get_accept_language() -> str:
    tag = _get_locale_tag()
    language = tag.split("-", 1)[0] or "en"
    if language == "en":
        return f"{tag},en;q=0.9"
    return f"{tag},{language};q=0.9,en-US;q=0.8,en;q=0.7"


SEC_CH_UA_MOBILE = "?0"
SEC_CH_UA_BITNESS = '"64"'
