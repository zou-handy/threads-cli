"""Dependency-floor guards for curl_cffi (GHSA-qw2m-4pqf-rmpp / CVE-2026-33752)."""

from __future__ import annotations

import re
from pathlib import Path

PYPROJECT = Path(__file__).resolve().parent.parent / "pyproject.toml"


def _declared_specifiers() -> dict[str, str]:
    text = PYPROJECT.read_text(encoding="utf-8")
    block = re.search(r"^dependencies\s*=\s*\[\s*$(.*?)^\]\s*$", text, re.S | re.M)
    assert block, "could not locate dependencies = [...] in pyproject.toml"
    specifiers: dict[str, str] = {}
    for raw in re.findall(r'"([^"]+)"', block.group(1)):
        name, sep, version = raw.partition(">=")
        if sep:
            specifiers[name.strip().lower()] = ">=" + version.strip()
    return specifiers


def _parse_version_tuple(raw: str) -> tuple[int, ...]:
    lower = raw.split(",", 1)[0].strip()
    match = re.match(r"^(\d+)(?:\.(\d+))?(?:\.(\d+))?", lower)
    if not match:
        return (0, 0, 0)
    return tuple(int(group or 0) for group in match.groups())


def test_curl_cffi_floor_excludes_cve_2026_33752() -> None:
    """GHSA-qw2m-4pqf-rmpp (CVE-2026-33752): redirect SSRF, fixed in 0.15.0."""
    specifier = _declared_specifiers()["curl_cffi"]
    min_version = _parse_version_tuple(specifier.removeprefix(">="))
    assert min_version >= (0, 15, 0), (
        f"curl_cffi floor must be >=0.15.0 to exclude CVE-2026-33752; got {specifier}"
    )


def test_installed_curl_cffi_meets_safe_floor() -> None:
    import curl_cffi

    raw = getattr(curl_cffi, "__version__", "0")
    assert _parse_version_tuple(raw) >= (0, 15, 0), (
        f"installed curl_cffi {raw} is affected by CVE-2026-33752"
    )
