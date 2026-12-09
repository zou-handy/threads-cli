---
name: threads-cli
description: Read-only Meta Threads CLI for humans and AI agents — zero-login public profiles, posts, replies, reposts, and search, plus opt-in local session reuse for exporting personal Saved posts.
version: "0.1.0"
tags:
  - threads
  - meta
  - social-media
  - saved
  - cli
---

# threads-cli — Read-Only Meta Threads CLI

- **Binaries:** `threads` (alias: `threads-cli`)
- **Mode:** Strictly read-only (zero posting, liking, replying, or account mutations)
- **Public reads:** 100% zero-login by default (never reads local session)
- **Personal Saved reads:** Opt-in local session reuse stored at `$XDG_CONFIG_HOME/threads-cli/session.json` (`0600`)

## Setup

```bash
uv tool install threads-cli
# Or: pipx install threads-cli
```

## Pre-Flight Check (Before Authenticated Commands)

Always run sanitized diagnostics before calling `saved` or `search --auth`:

```bash
threads auth status --json
threads doctor --json
```

If `data.exists` is `false` or `data.expiredKeys` is non-empty, ask the user to export a fresh `threads.com` web session and run:

```bash
threads auth import --from-clipboard --json
# Or:
threads auth import --file /path/to/export.json --json
```

## Core Commands

### Zero-Login Public Reads

```bash
threads post "https://www.threads.com/share/<code>" --json
threads profile <handle> --limit 10 -c --yaml
threads replies <handle> --limit 20 --filter "kw1,kw2" -c --yaml
threads reposts <handle> --limit 15 -c --yaml
threads search "keyword" --limit 10 --recent -c --yaml
```

### Opt-In Personal Session Reuse & Local FTS5 Archive

```bash
# Export live Saved or Liked posts (first screen requires only 1 GET)
threads saved --limit 15 --json
threads liked --limit 15 -c --yaml
threads saved --limit 30 --pages 2 --delay 2.0 --md -o saved.md

# Incremental watermark sync into local SQLite FTS5 archive (stops on known codes)
threads sync --scope saved,liked --max-pages 3 --delay 1.5 --json

# Offline Meta Data Export import & millisecond offline search (0 network requests)
threads import-export /path/to/threads-export.zip --json
threads find "keyword" --scope saved --limit 15 -c --yaml
threads archive stats --json

# Authenticated keyword search
threads search "long tail query" --auth --limit 15 -c --yaml
```

## Agent Output Best Practices

- Prefer non-TTY YAML or `-c --yaml` to save LLM context tokens.
- Use `--json` when piping into `jq` or strict JSON parsers.
- All structured outputs follow [SCHEMA.md](./SCHEMA.md) (`ok`, `schema_version: "1"`, `data`, `error`).

## Error Handling & Guardrails

- `not_authenticated` (exit `3`): Session missing or expired — ask user to re-import via `threads auth import`.
- `challenge_required` (exit `4`): Security checkpoint or CAPTCHA triggered — **stop immediately and report to user; never attempt to bypass or retry in a loop**.
- `rate_limited` (exit `5`): HTTP 429 or GraphQL `1675004` — stop and wait before retrying with a higher `--delay`.
- **Zero-Secret Rule:** Never print, log, or inspect raw `session.json` contents; use `threads auth status --json` for metadata checks only.
