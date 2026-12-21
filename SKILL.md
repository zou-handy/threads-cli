---
name: threads-cli
description: Read-only Meta Threads CLI for humans and AI agents — zero-login public profiles, posts, replies, reposts, and search, opt-in local session reuse, offline SQLite FTS5 archive, plus cached-embedding semantic search, rerank and AI tag-pack export.
version: "0.2.0"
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
- **Local archive:** SQLite database at `$XDG_DATA_HOME/threads-cli/archive.db`; default `find` is fully offline FTS5 search

## Setup

```bash
uv tool install threads-cli
# Or: pipx install threads-cli
```

## Pre-Flight Check (Before Authenticated Commands)

Always run sanitized diagnostics before calling `saved`, `liked`, `sync`, or `search --auth`:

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

### Semantic Search, Rerank & AI Tag Pack (0.2.x)

Default `threads find "<query>"` stays pure offline FTS5. The commands below require a local archive (`sync` or `import-export`) and use opt-in network calls:

- `threads find --semantic` embeds the query and any uncached archived posts in the selected scope, then ranks them by cosine similarity. Cached vectors in SQLite (`post_embeddings`) are reused; the query still needs an embedding request.
- `--rerank` is stage-2 reranking of the top coarse candidates via a standard `POST /rerank` cross-encoder. It requires `--semantic`.
- `threads tag` classifies archive posts with cached embeddings and writes a web-compatible AI tag pack. `--dry-run` inspects the archive/vector-cache plan without API calls or writing `--out`.

**Privacy notice:** `find --semantic` sends the query and any uncached post text in scope to the configured embedding provider; `tag` additionally sends the category prototypes. Remote providers process archive content remotely; only a local Ollama endpoint keeps it local. Do not describe semantic search or tagging as offline.

```bash
# Coarse semantic search (default provider: gemini)
threads find "agent memory" --semantic --scope saved --limit 10 --json

# Two-stage semantic search + cross-encoder rerank
threads find "agent memory" --semantic --rerank --scope all --limit 10 --json

# Choose another provider / model / endpoint
threads find "本地归档语义查询" --semantic --provider ollama --model nomic-embed-text --json
threads find "AI 工具" --semantic --provider siliconflow --model BAAI/bge-m3 --json

# Inspect a tag plan without network or file writes
threads tag --scope all --dry-run --json

# Classify and export the strict web-compatible tag pack
threads tag --scope saved -o threads_memory_tags.json --json
threads tag --categories-file categories.yaml --threshold 0.62 --margin 0.02 -o threads_memory_tags.json --json
```

**Providers and credentials** (`--provider` / `--model` / `--base-url` override defaults):

- `gemini` (default): `GEMINI_API_KEY` (or `GOOGLE_API_KEY`); default model `models/gemini-embedding-2`.
- `openai`: `OPENAI_API_KEY`; OpenAI-compatible base URL can come from `--base-url` or `OPENAI_BASE_URL`.
- `siliconflow`: `SILICONFLOW_API_KEY` (or `OPENAI_API_KEY`); default model `BAAI/bge-m3`.
- `ollama`: local OpenAI-compatible endpoint `http://127.0.0.1:11434/v1` by default; loopback needs no API key.
- Rerank uses `RERANK_API_KEY` (or the provider-specific fallback env vars), `--rerank-url`, `--rerank-model`; default endpoint is `https://api.siliconflow.cn/v1/rerank` with `BAAI/bge-reranker-v2-m3`.
- Prefer environment variables for keys; never print or pass secrets into shared command logs. Use `threads find --help` / `threads tag --help` for batching, dimensions, proxy and candidate options.
- `threads archive stats --json` reports cached vector counts per model.

**AI tag pack format:** `threads tag -o <file>` writes pure JSON `{"threads_memory_tags": {"<category>": ["<postCode>", ...]}}`, compatible with the web app's tag-pack parser. The stdout `--json`/`--yaml` output remains the standard summary envelope. Built-in categories are Threads-native; `--categories-file` accepts a JSON/YAML mapping of `{name: description}` (or a list with `name` + `description`) to define custom prototypes. `--threshold` (default `0.62`) and `--margin` tune how strict classification is.

## Agent Output Best Practices

- Prefer non-TTY YAML or `-c --yaml` to save LLM context tokens.
- Use `--json` when piping into `jq` or strict JSON parsers.
- All structured outputs follow [SCHEMA.md](./SCHEMA.md) (`ok`, `schema_version: "1"`, `data`, `error`).
- Do not claim semantic search or tagging is offline or zero-network; use `--dry-run` first when the user wants to preview cost/network impact.

## Error Handling & Guardrails

- `not_authenticated` (exit `3`): Session missing or expired — ask user to re-import via `threads auth import`.
- `challenge_required` (exit `4`): Security checkpoint or CAPTCHA triggered — **stop immediately and report to user; never attempt to bypass or retry in a loop**.
- `rate_limited` (exit `5`): HTTP 429 or GraphQL `1675004` — stop and wait before retrying with a higher `--delay`.
- `--rerank` without `--semantic` is invalid input; fix the command instead of retrying.
- On semantic provider auth/quota errors, check the required environment variable or chosen provider; do not loop retries or expose keys.
- **Zero-Secret Rule:** Never print, log, or inspect raw `session.json` or API key values; use `threads auth status --json` for session metadata checks only.
