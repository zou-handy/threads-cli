"""Structured exception hierarchy for threads-cli.

Each exception carries a stable ``error_code`` matching SCHEMA.md and a
deterministic CLI ``exit_code``. Exception messages must never embed raw
session tokens or secrets.
"""

from __future__ import annotations


class ThreadsError(RuntimeError):
    """Base exception for threads-cli."""

    error_code: str = "api_error"
    exit_code: int = 1


class AuthenticationError(ThreadsError):
    """Session file is missing, invalid, expired, or rejected by Threads."""

    error_code = "not_authenticated"
    exit_code = 3


class ChallengeRequiredError(ThreadsError):
    """Security challenge, checkpoint, or CAPTCHA encountered (fail closed)."""

    error_code = "challenge_required"
    exit_code = 4


class RateLimitError(ThreadsError):
    """Upstream rate limit (HTTP 429 or GraphQL 1675004) encountered."""

    error_code = "rate_limited"
    exit_code = 5


class NotFoundError(ThreadsError):
    """Target post, profile, or resource was not found or is unavailable."""

    error_code = "not_found"
    exit_code = 6


class NetworkError(ThreadsError):
    """Upstream transport or DNS/TLS failure."""

    error_code = "network_error"
    exit_code = 7


class SchemaChangedError(ThreadsError):
    """Upstream response structure could not be parsed cleanly."""

    error_code = "schema_changed"
    exit_code = 8


class InvalidInputError(ThreadsError):
    """Invalid CLI flags, URL, or input file."""

    error_code = "invalid_input"
    exit_code = 2


class DependencyError(ThreadsError):
    """Required runtime dependency (e.g. curl_cffi>=0.15.0) is unavailable."""

    error_code = "dependency_error"
    exit_code = 2
