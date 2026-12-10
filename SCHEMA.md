# Structured Output Schema

`threads-cli` uses a consistent, agent-friendly envelope for all machine-readable output (`--json`, `--yaml`, and non-TTY stdout).

## Success Envelope

```yaml
ok: true
schema_version: "1"
data: ...
pagination:
  nextCursor: "optional-opaque-cursor"
warnings:
  - "optional non-fatal diagnostic message"
```

- `pagination` is included when a paginated query returns a `nextCursor`.
- `warnings` is included only when non-fatal fallbacks or partial-page circuit-breaks occur.

## Error Envelope

```yaml
ok: false
schema_version: "1"
error:
  code: not_authenticated
  message: Local Threads session file not found...
```

## Output Selection Rules

- `--json` forces JSON envelope output.
- `--yaml` forces YAML envelope output.
- `--md` emits human/agent-readable Markdown lists (no wide tables) on list commands (`saved`, `profile`, `replies`, `reposts`, `search`).
- `-c` / `--compact` emits a reduced token-saving projection under `data` (and switches stdout away from Rich tables).
- `-o` / `--out <path>` writes the rendered output to a UTF-8 file and prints a 1-line summary to stderr.
- When no explicit format flag is passed:
  - `OUTPUT=json|yaml|md|rich|auto` overrides the default.
  - Non-TTY stdout automatically defaults to `yaml`.
  - Interactive TTY defaults to Rich tables/panels.

## Data Shapes

### Post List Commands (`saved`, `liked`, `profile`, `replies`, `reposts`, `search`, `find`)

Full mode (`data` is a list of post objects):

- `username`: string
- `fullName`: string
- `code`: string (Threads shortcode, or deterministic `export-self-<ts>-<hash>` for self-authored export entries)
- `pk`: string (numeric media primary key)
- `timestamp`: string (`YYYY-MM-DD HH:MM UTC` or empty)
- `text`: string
- `likes`: int
- `replies`: int
- `reposts`: int
- `quotes`: int
- `url`: string (`https://www.threads.com/@<username>/post/<code>`)
- `media`: list of `{url: string, type: "image" | "video"}`
- `scopes` (on `find`): list of archive scopes (`saved`, `liked`, `threads`)
- `semanticScore` (on `find --semantic`): cosine similarity score in `[-1.0, 1.0]`
- `rerankScore` (on `find --semantic --rerank`): stage-2 reranker relevance score
- `threadItems` (optional): list of follow-up post objects in the same thread chain

### Archive & Semantic Commands (`sync`, `import-export`, `archive stats`, `tag`)

- `sync`: `data` contains `{dbPath, totalPosts, synced: {<scope>: {fetched, added, updated, earlyStopped, latestCode}}}`
- `import-export`: `data` contains `{sourcePath, dbPath, filesProcessed, filesSkipped, imported: {<scope>: {parsed, added, updated}}, totalPosts}`
- `archive stats`: `data` contains `{dbPath, exists, sizeBytes, fileMode, permissionOk, totalPosts, scopes, watermarks, embeddings}`
- `tag`: `data` contains `{dbPath, scope, provider, model, threshold, margin, dryRun, outPath, totalPosts, postsWithText, postsSkippedEmpty, embeddingsReused, embeddingsComputed, taggedPosts, untaggedPosts, categoryCounts, threads_memory_tags}`; when `-o/--out` is given (and not `--dry-run`), writes raw web-compatible `{"threads_memory_tags": {...}}` JSON directly to that file.

Compact mode (`-c` / `--compact`):

- `author`: string
- `code`: string
- `time`: string
- `text`: string
- `likes`: int
- `url`: string
- `mediaCount` (optional): int
- `threadItems` (optional): list of compact post objects

### Single Post Command (`post`)

`data` is a single post object plus:

- `views`: int (full mode)
- `parentPosts` (optional): upstream thread posts if the target is a reply
- `comments`: list of featured comment objects (`username`, `timestamp`, `text`, `likes`, `url`, `media`)

### Session Status (`auth status`, `auth import`)

Strictly sanitized metadata — **never contains plaintext credential values**:

- `sessionFile`: string
- `exists`: bool
- `fileMode`: string or null (e.g. `"0o600"`)
- `permissionOk`: bool or null
- `sourceFormat`: string or null
- `importedAtUtc`: string or null
- `domains`: list of string
- `keyCount`: int
- `keys`: mapping of key name to `{present, length, domain, expiresUtc, expired, httpOnly, secure}`
- `missingRecommendedKeys`: list of string
- `expiredKeys`: list of string
- `curlCffiAvailable`: bool
- `curlCffiVersion`: string or null

### Diagnostics (`doctor`)

`data.checks` is a list of `{name, status, detail}` entries (`status` is `ok | info | warn | error`). Never emits session secrets.

## Error Codes & Exit Codes

- `invalid_input` (exit `2`): bad flags, conflicting options, missing file
- `dependency_error` (exit `2`): missing `curl_cffi>=0.15.0` when authenticated mode is requested
- `not_authenticated` (exit `3`): session missing, expired, invalid, or redirected to `/login`
- `challenge_required` (exit `4`): security checkpoint, `/challenge`, or human verification detected (immediate stop)
- `rate_limited` (exit `5`): HTTP 429 or GraphQL `1675004` rate limit (immediate stop)
- `not_found` (exit `6`): target post/profile not found
- `network_error` (exit `7`): upstream connection/timeout failure
- `schema_changed` (exit `8`): unexpected non-JSON or non-object upstream payload
- `api_error` (exit `1`): generic upstream failure
