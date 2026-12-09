"""Opt-in local session management for threads-cli (strictly read-only, zero plaintext output).

Public commands never call this module. Only ``saved`` and explicit ``search --auth``
load the local session file stored under ``$XDG_CONFIG_HOME/threads-cli/session.json``
(or ``~/.config/threads-cli/session.json``) with owner-only permissions (0700 dir / 0600 file).
"""

from __future__ import annotations

import datetime
import json
import os
import re
import shlex
import shutil
import stat
import subprocess
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import IO, Any, Iterator

from .constants import RECOMMENDED_SESSION_KEYS, REQUIRED_SESSION_KEYS
from .exceptions import AuthenticationError
from .models import SessionKeyStatus, SessionSummary

_OWNER_ONLY_DIR = 0o700
_OWNER_ONLY_FILE = 0o600
_SAFE_KEY_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")

_CURL_CFFI_VERSION: str | None
try:
    from curl_cffi import __version__ as _imported_cffi_version

    _CURL_CFFI_VERSION = _imported_cffi_version
except Exception:
    _CURL_CFFI_VERSION = None


def get_curl_cffi_version() -> str | None:
    return _CURL_CFFI_VERSION


def _normalize_timestamp(val: Any) -> int | None:
    if val is None or val == "":
        return None
    try:
        num = float(val)
        if num <= 0:
            return None
        if num > 1e12:
            num /= 1000.0
        return int(num)
    except Exception:
        return None


def _format_utc_date(ts: Any) -> str | None:
    norm = _normalize_timestamp(ts)
    if norm is None:
        return None
    try:
        return datetime.datetime.fromtimestamp(
            norm, tz=datetime.timezone.utc
        ).strftime("%Y-%m-%d")
    except Exception:
        return None


def _domain_priority(domain: str) -> int:
    d = (domain or "").strip().lower().lstrip(".")
    if d == "threads.com" or d.endswith(".threads.com"):
        return 3
    if d == "threads.net" or d.endswith(".threads.net"):
        return 2
    if not d:
        return 1
    if d == "instagram.com" or d.endswith(".instagram.com"):
        return 0
    return -1


def _parse_semicolon_pairs(raw_str: str) -> list[dict[str, Any]]:
    entries: list[dict[str, Any]] = []
    for part in raw_str.split(";"):
        if "=" not in part:
            continue
        k, v = part.split("=", 1)
        k = k.strip()
        v = v.strip()
        if k and _SAFE_KEY_NAME_RE.match(k):
            entries.append(
                {
                    "name": k,
                    "value": v,
                    "domain": ".threads.com",
                    "path": "/",
                    "expires": None,
                    "httpOnly": None,
                    "secure": True,
                }
            )
    return entries


def parse_session_payload(raw_text: str) -> dict[str, Any]:
    """Parse exported web session data from common browser/CLI formats.

    Supports JSON arrays, Playwright storage_state JSON, normalized v1 session JSON,
    flat JSON objects, Netscape TSV (including ``#HttpOnly_``), cURL commands,
    header strings, and ``KEY=VALUE`` env lines. Never echoes raw input in errors.
    """
    stripped = (raw_text or "").strip()
    if not stripped:
        raise AuthenticationError("Input payload is empty; cannot import session.")

    fmt = "unknown"
    raw_entries: list[dict[str, Any]] = []

    parsed_json: Any = None
    if stripped.startswith("[") or stripped.startswith("{"):
        try:
            parsed_json = json.loads(stripped)
        except Exception:
            parsed_json = None

    if (
        isinstance(parsed_json, list)
        and parsed_json
        and all(isinstance(x, dict) for x in parsed_json)
    ):
        if any("name" in x and "value" in x for x in parsed_json):
            fmt = "json_session_array"
            for item in parsed_json:
                name = str(item.get("name", "")).strip()
                val = str(item.get("value", ""))
                if not name or not _SAFE_KEY_NAME_RE.match(name):
                    continue
                exp = (
                    item.get("expirationDate")
                    if item.get("expirationDate") is not None
                    else item.get("expires", item.get("expiry"))
                )
                raw_entries.append(
                    {
                        "name": name,
                        "value": val,
                        "domain": str(item.get("domain", "")).strip().lower(),
                        "path": str(item.get("path", "/") or "/"),
                        "expires": _normalize_timestamp(exp),
                        "httpOnly": (
                            item.get("httpOnly")
                            if isinstance(item.get("httpOnly"), bool)
                            else None
                        ),
                        "secure": (
                            item.get("secure")
                            if isinstance(item.get("secure"), bool)
                            else None
                        ),
                    }
                )
    elif isinstance(parsed_json, dict):
        seq: list[Any] | None = None
        if isinstance(parsed_json.get("entries"), list):
            seq = parsed_json["entries"]
            fmt = "normalized_session_json"
        elif isinstance(parsed_json.get("cookies"), list):
            seq = parsed_json["cookies"]
            fmt = "json_storage_state"

        if seq is not None and all(isinstance(x, dict) for x in seq):
            for item in seq:
                name = str(item.get("name", "")).strip()
                val = str(item.get("value", ""))
                if not name or not _SAFE_KEY_NAME_RE.match(name):
                    continue
                exp = (
                    item.get("expirationDate")
                    if item.get("expirationDate") is not None
                    else item.get("expires", item.get("expiry"))
                )
                raw_entries.append(
                    {
                        "name": name,
                        "value": val,
                        "domain": str(item.get("domain", "")).strip().lower(),
                        "path": str(item.get("path", "/") or "/"),
                        "expires": _normalize_timestamp(exp),
                        "httpOnly": (
                            item.get("httpOnly")
                            if isinstance(item.get("httpOnly"), bool)
                            else None
                        ),
                        "secure": (
                            item.get("secure")
                            if isinstance(item.get("secure"), bool)
                            else None
                        ),
                    }
                )
        else:
            fmt = "json_object"
            for k, v in parsed_json.items():
                name = str(k).strip()
                if not name or not _SAFE_KEY_NAME_RE.match(name) or not isinstance(v, str):
                    continue
                raw_entries.append(
                    {
                        "name": name,
                        "value": v,
                        "domain": ".threads.com",
                        "path": "/",
                        "expires": None,
                        "httpOnly": None,
                        "secure": True,
                    }
                )

    if not raw_entries:
        netscape_rows: list[tuple[list[str], bool]] = []
        for line in stripped.splitlines():
            ls = line.strip()
            if not ls:
                continue
            http_only_hint = False
            if ls.startswith("#HttpOnly_"):
                ls = ls[len("#HttpOnly_") :]
                http_only_hint = True
            elif ls.startswith("#"):
                continue
            parts = ls.split("\t")
            if len(parts) >= 7:
                netscape_rows.append((parts, http_only_hint))
        if netscape_rows:
            fmt = "netscape_tsv"
            for parts, http_only_hint in netscape_rows:
                name = parts[5].strip()
                val = parts[6]
                if not name or not _SAFE_KEY_NAME_RE.match(name):
                    continue
                raw_entries.append(
                    {
                        "name": name,
                        "value": val,
                        "domain": parts[0].strip().lower(),
                        "path": parts[2].strip() or "/",
                        "expires": _normalize_timestamp(parts[4]),
                        "httpOnly": True if http_only_hint else None,
                        "secure": parts[3].strip().upper() == "TRUE",
                    }
                )

    if not raw_entries and (
        stripped.lower().startswith("curl ") or "\ncurl " in stripped.lower()
    ):
        found_hdrs: list[str] = []
        for m in re.finditer(
            r"(?:-H|--header)\s+(['\"])cookie:\s*(.+?)\1", stripped, flags=re.I | re.S
        ):
            found_hdrs.append(m.group(2))
        for m in re.finditer(
            r"(?:-b|--cookie)\s+(['\"])(.+?)\1", stripped, flags=re.I | re.S
        ):
            found_hdrs.append(m.group(2))
        if found_hdrs:
            fmt = "curl_command"
            for hdr in found_hdrs:
                raw_entries.extend(_parse_semicolon_pairs(hdr))

    if not raw_entries:
        cand = stripped
        explicit_hdr = False
        if cand.lower().startswith("cookie:"):
            cand = cand.split(":", 1)[1].strip()
            explicit_hdr = True
        if ";" in cand and "=" in cand and "\n" not in cand:
            pairs = _parse_semicolon_pairs(cand)
            if pairs:
                fmt = "header_session_string" if explicit_hdr else "semicolon_kv_string"
                raw_entries.extend(pairs)

    if not raw_entries and "=" in stripped:
        env_map = {
            "THREADS_SESSION_ID": "sessionid",
            "THREADS_SESSION": "sessionid",
            "THREADS_CSRF_TOKEN": "csrftoken",
            "THREADS_CSRF": "csrftoken",
            "THREADS_DS_USER_ID": "ds_user_id",
        }
        parsed_env: list[dict[str, Any]] = []
        for line in stripped.splitlines():
            ls = line.strip()
            if not ls or ls.startswith("#"):
                continue
            if ls.startswith("export "):
                ls = ls[len("export ") :].strip()
            if "=" not in ls:
                continue
            k, v = ls.split("=", 1)
            k = k.strip()
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in ("'", '"'):
                v = v[1:-1]
            if k in ("THREADS_SESSION_STRING", "THREADS_COOKIE_HEADER"):
                parsed_env.extend(_parse_semicolon_pairs(v))
                continue
            mapped = env_map.get(k, k)
            if mapped and _SAFE_KEY_NAME_RE.match(mapped):
                parsed_env.append(
                    {
                        "name": mapped,
                        "value": v,
                        "domain": ".threads.com",
                        "path": "/",
                        "expires": None,
                        "httpOnly": None,
                        "secure": True,
                    }
                )
        if parsed_env:
            fmt = "env_kv"
            raw_entries.extend(parsed_env)

    if not raw_entries:
        raise AuthenticationError(
            "Unrecognized session format. Supported: JSON array, Playwright storage_state, "
            "Netscape TSV, header string, cURL command, or KEY=VALUE lines."
        )

    threads_entries = [e for e in raw_entries if _domain_priority(e.get("domain", "")) >= 1]
    scoped = (
        threads_entries
        if threads_entries
        else [e for e in raw_entries if _domain_priority(e.get("domain", "")) == 0]
    )
    if not scoped:
        raise AuthenticationError(
            "No threads.com or threads.net session entries were found in the payload."
        )

    by_name: dict[str, dict[str, Any]] = {}
    for entry in scoped:
        name = entry["name"]
        prev = by_name.get(name)
        if prev is None:
            by_name[name] = entry
            continue
        prev_score = (_domain_priority(prev.get("domain", "")), 1 if prev.get("value") else 0)
        curr_score = (_domain_priority(entry.get("domain", "")), 1 if entry.get("value") else 0)
        if curr_score >= prev_score:
            by_name[name] = entry

    entries = [by_name[k] for k in sorted(by_name.keys())]
    non_empty = {e["name"] for e in entries if str(e.get("value", "")).strip()}
    missing_req = [k for k in REQUIRED_SESSION_KEYS if k not in non_empty]
    if missing_req:
        raise AuthenticationError(
            f"Parsed session is missing required non-empty keys: {', '.join(missing_req)} "
            f"(detected format: {fmt})."
        )

    preserved_fmt: str | None = None
    preserved_ts: str | None = None
    if (
        isinstance(parsed_json, dict)
        and parsed_json.get("version") == 1
        and isinstance(parsed_json.get("entries"), list)
    ):
        sf = parsed_json.get("source_format")
        ts = parsed_json.get("imported_at_utc")
        if isinstance(sf, str) and sf:
            preserved_fmt = sf
        if isinstance(ts, str) and ts:
            preserved_ts = ts

    domains = sorted({e["domain"] for e in entries if e.get("domain")} | {"threads.com"})
    return {
        "version": 1,
        "source_format": preserved_fmt or fmt,
        "imported_at_utc": preserved_ts
        or datetime.datetime.now(tz=datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "domains": domains,
        "entries": entries,
    }


@contextmanager
def _open_owner_only(path: Path) -> Iterator[IO[str]]:
    """Atomically write ``path`` with 0600 permissions using O_CREAT|O_EXCL|O_NOFOLLOW."""
    flags = (
        os.O_WRONLY
        | os.O_CREAT
        | os.O_EXCL
        | getattr(os, "O_NOFOLLOW", 0)
        | getattr(os, "O_BINARY", 0)
    )
    tmp_path = path.parent / f".{path.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
    fd = os.open(str(tmp_path), flags, _OWNER_ONLY_FILE)
    handle: IO[str] | None = None
    try:
        try:
            fchmod = getattr(os, "fchmod", None)
            if fchmod is not None:
                fchmod(fd, _OWNER_ONLY_FILE)
            else:  # pragma: no cover
                os.chmod(str(tmp_path), _OWNER_ONLY_FILE)
        except OSError:  # pragma: no cover
            pass
        handle = os.fdopen(fd, "w", encoding="utf-8")
        fd = -1
        yield handle
        handle.flush()
        os.fsync(handle.fileno())
        handle.close()
        handle = None
        os.replace(str(tmp_path), str(path))
        try:
            os.chmod(str(path), _OWNER_ONLY_FILE)
        except OSError:  # pragma: no cover
            pass
    except BaseException:
        if handle is not None:
            try:
                handle.close()
            except OSError:
                pass
        elif fd >= 0:
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            tmp_path.unlink()
        except OSError:
            pass
        raise


def save_session_file(session_data: dict[str, Any], path: Path) -> str:
    """Persist normalized session JSON with 0700 parent directory and 0600 file mode."""
    parent = path.parent
    parent.mkdir(mode=_OWNER_ONLY_DIR, parents=True, exist_ok=True)
    try:
        os.chmod(str(parent), _OWNER_ONLY_DIR)
    except OSError:
        pass

    if path.is_symlink():
        raise AuthenticationError(
            "Refusing to write session file through a symbolic link; remove the symlink first."
        )

    payload = json.dumps(session_data, ensure_ascii=False, indent=2) + "\n"
    with _open_owner_only(path) as handle:
        handle.write(payload)
    return oct(stat.S_IMODE(os.stat(path).st_mode))


def clear_session_file(path: Path) -> bool:
    """Delete the stored local session file if it exists. Returns True if removed."""
    if path.is_symlink() or path.is_file():
        path.unlink()
        return True
    return False


def load_session(path: Path) -> dict[str, Any]:
    """Load session from THREADS_SESSION_STRING env or local XDG session.json."""
    env_session = os.environ.get("THREADS_SESSION_STRING", "").strip()
    if env_session:
        return parse_session_payload(env_session)
    if not path.is_file():
        raise AuthenticationError(
            f"Local Threads session file not found: {path}. "
            "Run `threads auth import --file <export>` or `threads auth import --from-clipboard`."
        )
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise AuthenticationError(
            f"Could not read local session file ({exc.__class__.__name__})."
        ) from None
    return parse_session_payload(raw)


def session_to_request_map(session_data: dict[str, Any]) -> dict[str, str]:
    """Convert normalized session entries into a {name: value} mapping for requests."""
    return {
        str(e["name"]): str(e["value"])
        for e in (session_data.get("entries") or [])
        if e.get("name") and str(e.get("value", "")).strip()
    }


def summarize_session_sanitized(
    session_data: dict[str, Any] | None,
    path: Path,
    *,
    import_source: str | None = None,
) -> SessionSummary:
    """Build a strictly sanitized SessionSummary with ZERO plaintext credential values."""
    exists = path.is_file()
    mode_str: str | None = None
    perm_ok: bool | None = None
    if exists:
        st_mode = stat.S_IMODE(os.stat(path).st_mode)
        mode_str = oct(st_mode)
        perm_ok = (st_mode & 0o077) == 0

    if session_data is None:
        return SessionSummary(
            session_file=str(path),
            exists=exists,
            file_mode=mode_str,
            permission_ok=perm_ok,
            source_format=None,
            imported_at_utc=None,
            domains=[],
            key_count=0,
            keys={},
            missing_recommended_keys=list(RECOMMENDED_SESSION_KEYS),
            expired_keys=[],
            curl_cffi_available=bool(_CURL_CFFI_VERSION),
            curl_cffi_version=_CURL_CFFI_VERSION,
            import_source=import_source,
        )

    now_ts = int(time.time())
    keys_info: dict[str, SessionKeyStatus] = {}
    for entry in session_data.get("entries") or []:
        name = str(entry.get("name") or "")
        if not name:
            continue
        val = str(entry.get("value", ""))
        exp = _normalize_timestamp(entry.get("expires"))
        keys_info[name] = SessionKeyStatus(
            name=name,
            present=bool(val.strip()),
            length=len(val),
            domain=str(entry.get("domain") or ""),
            expires_utc=_format_utc_date(exp),
            expired=(exp < now_ts) if exp is not None else False,
            http_only=entry.get("httpOnly") if isinstance(entry.get("httpOnly"), bool) else None,
            secure=entry.get("secure") if isinstance(entry.get("secure"), bool) else None,
        )

    missing_recommended = [
        k for k in RECOMMENDED_SESSION_KEYS if not (keys_info.get(k) and keys_info[k].present)
    ]
    expired_keys = [k for k, info in keys_info.items() if info.expired]

    return SessionSummary(
        session_file=str(path),
        exists=exists,
        file_mode=mode_str,
        permission_ok=perm_ok,
        source_format=session_data.get("source_format"),
        imported_at_utc=session_data.get("imported_at_utc"),
        domains=list(session_data.get("domains") or []),
        key_count=len(keys_info),
        keys=keys_info,
        missing_recommended_keys=missing_recommended,
        expired_keys=expired_keys,
        curl_cffi_available=bool(_CURL_CFFI_VERSION),
        curl_cffi_version=_CURL_CFFI_VERSION,
        import_source=import_source,
    )


def read_clipboard_silently() -> tuple[str, str]:
    """Read system clipboard silently using THREADS_CLI_CLIPBOARD_CMD or auto-discovered tools."""
    env_cmd = os.environ.get("THREADS_CLI_CLIPBOARD_CMD", "").strip()
    candidates: list[list[str]] = []
    if env_cmd:
        candidates.append(shlex.split(env_cmd))
    else:
        probe_table: list[tuple[str, list[str]]] = [
            ("rsh-clip", ["rsh-clip", "get"]),
            ("pbpaste", ["pbpaste"]),
            ("wl-paste", ["wl-paste", "--no-newline"]),
            ("xclip", ["xclip", "-o", "-selection", "clipboard"]),
            ("xsel", ["xsel", "--clipboard", "--output"]),
            ("powershell.exe", ["powershell.exe", "-NoProfile", "-Command", "Get-Clipboard"]),
        ]
        for exe, cmd in probe_table:
            if shutil.which(exe):
                candidates.append(cmd)

    if not candidates:
        raise AuthenticationError(
            "No supported clipboard command found in PATH "
            "(supported: rsh-clip, pbpaste, wl-paste, xclip, xsel, powershell; "
            "or set THREADS_CLI_CLIPBOARD_CMD)."
        )

    last_err = "unknown"
    for cmd in candidates:
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=10)
        except Exception as exc:
            last_err = exc.__class__.__name__
            continue
        if proc.returncode == 0:
            return proc.stdout.decode("utf-8", errors="replace"), cmd[0]
        last_err = f"{cmd[0]} exit={proc.returncode}"

    raise AuthenticationError(f"Failed to read system clipboard ({last_err}).")
