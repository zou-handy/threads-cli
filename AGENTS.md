# AGENTS.md — Contributor & Coding-Agent Guide

## Development Setup

```bash
uv sync --extra dev
uv run ruff check .
uv run mypy threads_cli
uv run pytest -q
```

Real-network smoke tests are marked `@pytest.mark.smoke` and excluded by default (`addopts = "-m 'not smoke'"`). Never enable real-network tests in CI.

## Architecture Map

- `threads_cli/__init__.py`: PEP 562 lazy public exports (`__version__`, `ThreadsClient`, models, exceptions, serializers).
- `threads_cli/cli.py`: Click root group (`_ThreadsGroup`) mapping typed exceptions to `SCHEMA.md` envelopes.
- `threads_cli/commands/`: Subcommand modules (`public.py`, `saved.py`, `archive_cmd.py`, `auth_cmd.py`, `meta.py`). Keep commands thin; business logic belongs in `client.py` / `archive.py` / `export_importer.py` / `auth.py` / `parser.py`.
- `threads_cli/archive.py`: Local SQLite + FTS5 (`tokenize='trigram'`) archive with owner-only `0700`/`0600` permissions, multi-scope deduplication, watermark persistence, and hybrid CJK/English offline search.
- `threads_cli/export_importer.py`: Zero-network Meta Threads Data Export importer (`.zip`, directory, or `.json`) with idempotent Latin-1 UTF-8 mojibake repair and strict private-DM skipping (`messages/inbox/*`).
- `threads_cli/client.py`: Strictly read-only `ThreadsClient`. Public methods must never read local session files; authenticated methods (`fetch_saved`, `fetch_liked`, `search(auth=True)`) use `curl_cffi` Chrome TLS alignment, watermark early-stop, and fail-closed circuit-breakers.
- `threads_cli/auth.py`: XDG `session.json` parsing, `O_CREAT | O_EXCL | O_NOFOLLOW` owner-only (`0700`/`0600`) atomic writer, clipboard discovery, and zero-plaintext `SessionSummary`.
- `threads_cli/constants.py`: Dynamic Chrome TLS/UA/Sec-CH-UA synchronization and protocol constants.
- `threads_cli/ssr.py`: SSR HTML token/preloader extraction and authenticated HTML circuit-breakers.
- `threads_cli/graphql.py`: GraphQL request builders, JSON/error guards, and dynamic Saved pagination query discovery.
- `threads_cli/parser.py`: Pure-function SSR/JSON-LD/GraphQL parsers (100% offline testable with fixtures).
- `threads_cli/models.py`: Typed dataclasses (`Author`, `Media`, `Metrics`, `Post`, `Comment`, `PostDetail`, `ThreadGroup`, `PageResult`, `SessionSummary`).
- `threads_cli/output.py` & `serialization.py`: Unified `schema_version: "1"` envelope, non-TTY YAML auto-detection, `-c/--compact`, Rich rendering, and Markdown export.
- `threads_cli/config.py`: XDG path resolution and YAML config normalization.
- `threads_cli/exceptions.py`: Typed exceptions with stable `error_code` and `exit_code`.

## Hard Security & Compliance Red Lines

1. **Strictly Read-Only**: Do not add posting, liking, replying, deleting, or unsaving mutations.
2. **Zero Secret Leakage**: Never log, print, or include raw session values in stdout, stderr, JSON/YAML/Markdown output, or exception messages. Verify with `tests/test_no_secret_leak.py`.
3. **Owner-Only Permissions**: Any session or sensitive local artifact must be written atomically with `O_CREAT | O_EXCL | O_NOFOLLOW`, `0o700` dir, and `0o600` file mode. Verify with `tests/test_permissions.py`.
4. **Dependency Floor**: Keep `curl_cffi>=0.15.0` to exclude CVE-2026-33752 (GHSA-qw2m-4pqf-rmpp). Verify with `tests/test_curl_cffi_floor.py`.
5. **Fail-Closed Circuit-Breakers**: Never attempt to solve, wait out, or bypass CAPTCHAs, `/challenge/`, `/checkpoint/`, or login walls. Immediately raise `ChallengeRequiredError` / `AuthenticationError` / `RateLimitError`.
6. **Zero Hardcoded Private Data**: Never hardcode personal paths, usernames, account IDs, or private tokens anywhere in source, tests, or fixtures.
