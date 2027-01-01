# threads-cli

[![CI](https://github.com/zou-handy/threads-cli/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zou-handy/threads-cli/actions/workflows/ci.yml)
[![Pages](https://github.com/zou-handy/threads-cli/actions/workflows/pages.yml/badge.svg?branch=main)](https://zou-handy.github.io/threads-cli/)
[![Python](https://img.shields.io/badge/python-%3E%3D3.10-blue.svg)](https://pypi.org/project/threads-cli/)
[![License](https://img.shields.io/badge/license-Apache--2.0-green.svg)](./LICENSE)

A read-only, terminal-first Meta Threads CLI and Python library for humans and AI agents (Claude Code, Cursor, Antigravity, MCP): read public profiles, posts, replies, reposts, and search with **zero login by default**, plus **opt-in local session reuse** for exporting your own Saved & Liked collections, **offline Meta Data Export import**, **SQLite FTS5 millisecond local search**, [**public web search**](https://zou-handy.github.io/threads-cli/search.html) and an [**offline mobile archive**](https://zou-handy.github.io/threads-cli/).

[English](#english) | [中文](#中文)

---

## English

### Highlights

- **Zero-Login Public Default**: `profile`, `replies`, `reposts`, `post`, and default `search` work completely anonymously via SSR + public Relay queries — no account credentials, no browser extension, and no API key required.
- **Opt-In Personal Saved & Liked Export (`saved` / `liked`)**: Meta's official Threads Graph API does not expose Saved or Liked endpoints. `threads-cli` provides an explicit, strictly read-only local session-reuse path (`threads auth import` + `threads saved` / `threads liked`) powered by first-screen SSR and dynamic Relay pagination discovery.
- **Local SQLite + FTS5 Archive & Incremental Watermark Sync (`sync` / `find` / `import-export`)**:
  - `threads import-export <export.zip|dir|file.json>`: Import years of historical Meta Threads Data Exports (`saved_threads.json`, `liked_threads.json`, `threads_and_replies.json`) completely offline with zero network requests — automatically repairs Meta's Latin-1 UTF-8 double encoding (mojibake), skips private DMs (`messages/inbox/*`), and cross-merges Saved captions with Liked author handles on shared post codes.
  - `threads sync --scope saved,liked`: Incremental watermark sync — fetches SSR first screen and stops immediately as soon as a known post `code` is reached, minimizing request volume.
  - `threads find "<query>"`: Pure offline millisecond search over CJK and English archives via SQLite FTS5 `trigram` + short-token hybrid matching.
- **Read-Only & Fail-Closed Compliance**: Zero write/mutation endpoints (no auto-posting, liking, replying, or unsaving). Authenticated requests enforce minimum pacing (`--delay >= 1.5s`), page caps, Chrome-aligned TLS/UA (`curl_cffi>=0.15.0`), and immediate circuit-breakers on HTTP 401/403/429, `/login`, `/challenge`, CAPTCHA interstitials, or GraphQL rate limits — **never attempts bypass**.
- **Owner-Only XDG Secret & Archive Hygiene**: Sessions live at `$XDG_CONFIG_HOME/threads-cli/session.json` and archives at `$XDG_DATA_HOME/threads-cli/archive.db` with `0700` directories, `0600` files, and `O_NOFOLLOW` symlink defense. Neither CLI output nor exceptions ever emit plaintext tokens.
- **Agent-First Structured Output**: Unified `{ok, schema_version: "1", data, pagination?, error?}` envelope ([SCHEMA.md](./SCHEMA.md)). Non-TTY stdout automatically defaults to YAML; use `--json`, `--yaml`, `--md`, `-c/--compact`, and `-o/--out`.

### Mobile search without a terminal

[**Search public Threads posts**](https://zou-handy.github.io/threads-cli/search.html) by keyword, switch between Top and Recent and open the original post. No login, ZIP or CLI is needed. For longer queries, the browser checks returned post text for the full phrase. If no full match appears, it tries up to two keywords, then groups full matches above partial matches and highlights the matching text. Recent sorts each group separately.

**Filter locally** searches the current batch on the device, including candidates outside the first two groups. Try `"Claude Code" 闪退 -广告` or `@author`. Spaces require every term. Common Chinese variants, full-width characters and one- or two-character substrings work in both the filter and the offline archive. Local filters make no requests. A new public search, switching Top/Recent, or reloading replaces the in-memory batch.

The [search service](./search_service/) sends the submitted phrase and any follow-up terms to Threads anonymously. Each lookup returns up to 12 candidates. Results are deduplicated by post code. Matching accounts for case, common Simplified/Traditional Chinese characters and spacing or punctuation between Chinese characters. Only returned text can be checked. Signed-in results may differ.

**Local archive** — Import your own export separately to search saved, liked and authored posts offline.

- Live page: **[https://zou-handy.github.io/threads-cli/](https://zou-handy.github.io/threads-cli/)** (source in [`web/`](./web))
- Strict CSP (`connect-src 'none'`, zero external CDNs, works in airplane mode) — parses your Meta Threads export ZIP locally via native `DecompressionStream('deflate-raw')`, skips `messages/inbox/*`, repairs Meta UTF-8 mojibake, cross-merges Saved + Liked posts, persists to local IndexedDB with one-click clear, and copies filtered compact Markdown for AI.

<details>
<summary>Visual Guide: How to export your Threads JSON ZIP on mobile (6 steps)</summary>

1. Open Threads → **Settings** → **Meta Accounts Center** → **Your information and permissions** → **Export your information** (do not tap *App connections* at the bottom).
2. Tap **Create export** → select only your **Threads** profile (locked to *Export to device · Once*) → switch **Format** from default **HTML** to **JSON** → **Start export** (typically takes ~5 minutes; feel free to switch away and wait for the notification).
3. Reopen **Export your information → Current activity**, tap **Download** (confirm twice) to save the `.zip` to your phone, and load it directly on the offline page above or via `threads import-export <export.zip>`.

<p>
  <img src="./web/assets/guide-step-1.webp" width="160" alt="Step 1: Settings to Meta Accounts Center" />
  <img src="./web/assets/guide-step-2.webp" width="160" alt="Step 2: Your information and permissions to Export" />
  <img src="./web/assets/guide-step-3.webp" width="160" alt="Step 3: Select Threads profile" />
  <img src="./web/assets/guide-step-4.webp" width="160" alt="Step 4: Tap Format (default HTML)" />
  <img src="./web/assets/guide-step-5.webp" width="160" alt="Step 5: Switch to JSON and start export" />
  <img src="./web/assets/guide-step-6.webp" width="160" alt="Step 6: Reopen Current activity and tap Download" />
</p>

</details>

### Installation

```bash
# Recommended: uv tool (fast, isolated)
uv tool install threads-cli

# Alternative: pipx
pipx install threads-cli
```

Install from source for development:

```bash
git clone https://github.com/zou-handy/threads-cli.git
cd threads-cli
uv sync --extra dev
```

Both `threads` and `threads-cli` commands are installed.

### Quick Start (Zero-Login Public Reading)

```bash
# Read a public post or /share/ link with parent chain and featured replies
threads post "https://www.threads.com/@zuck/post/Dgps-VkkfXs"

# Read a user's recent public posts, replies, or reposts
threads profile zuck --limit 10
threads replies zuck --limit 20 --filter "AI,open"
threads reposts zuck --limit 10

# Public keyword search
threads search "Claude Code" --limit 10
threads search "AI" --recent --json
```

### Offline Archive: Meta Data Export + Local FTS5 Search (Zero Login Needed)

```bash
# Import your official Meta Threads Data Export (.zip, folder, or single .json) — 0 network requests
threads import-export ~/Downloads/threads-export.zip

# Search thousands of saved/liked/authored posts offline in milliseconds (CJK + English)
threads find "agent architecture" --scope saved --limit 10
threads find "产品经理" --scope all -c --yaml
threads find "SQLite" --author @alice --md -o notes.md

# Inspect archive counts, scope watermarks, and 0600 permissions
threads archive stats
```

### Semantic Search, Rerank & AI Tag Pack (Opt-In Network)

Default `find` is pure offline FTS5. Semantic search and tagging reuse cached embeddings stored in `archive.db`, but send data to the selected embedding provider: `find --semantic` sends the query and uncached in-scope post text; `tag` also sends category prototypes. Use `--provider ollama` to keep everything local.

```bash
# Cached-embedding cosine search (Gemini by default)
threads find "agent memory" --semantic --scope saved --limit 10 --json

# Stage 2: rerank coarse candidates with a POST /rerank cross-encoder
threads find "agent memory" --semantic --rerank --limit 10 --json

# Providers: gemini | openai | siliconflow | ollama
threads find "本地语义检索" --semantic --provider ollama --model nomic-embed-text --json

# Zero-shot classification into a web-compatible AI tag pack
threads tag --scope all --dry-run --json
threads tag --scope saved -o threads_memory_tags.json --json
```

Provider keys come from environment variables (`GEMINI_API_KEY` / `GOOGLE_API_KEY`, `OPENAI_API_KEY`, `SILICONFLOW_API_KEY`, and `RERANK_API_KEY` for rerank) and are never printed or stored in the archive. `threads tag --out <file>` writes `{"threads_memory_tags": {"category": ["postCode", ...]}}` for the offline web app's tag-pack parser; `--categories-file` supplies custom JSON/YAML prototypes, and `--threshold` / `--margin` control classification strictness. Run `threads find --help` and `threads tag --help` for all options.

### Opt-In Session Reuse (`saved` / `liked` / `sync` / `search --auth`)

Only needed when fetching live personal `/saved`, `/liked`, incremental `sync`, or authenticated search. Public commands never read your local session file.

```bash
# 1. Import an exported threads.com web session silently (JSON array, storage_state, Netscape, Header, cURL, or env)
threads auth import --file /path/to/exported-session.json
# Or pipe from stdin (zero shell-history exposure):
pbpaste | threads auth import -
# Or read from system clipboard (pbpaste / wl-paste / xclip / xsel / powershell, or set THREADS_CLI_CLIPBOARD_CMD):
threads auth import --from-clipboard

# 2. Verify sanitized metadata, expiry dates, and 0600 permissions (never prints secrets)
threads auth status
threads doctor

# 3. Live read-only export of Saved or Liked posts (first screen needs only 1 GET)
threads saved --limit 15 --json
threads liked --limit 15 --md -o liked.md

# 4. Incremental watermark sync into local SQLite FTS5 archive (auto early-stops on known codes)
threads sync --scope saved,liked --max-pages 3 --delay 1.5

# 5. Opt-in authenticated search
threads search "long tail query" --auth --limit 15

# 6. Remove stored local session anytime
threads auth clear
```

### Output Modes & Configuration

- Interactive TTY defaults to Rich tables/panels; non-TTY pipes automatically emit YAML.
- Override via `--json`, `--yaml`, `--md`, `-c/--compact`, `-o/--out <path>`, `OUTPUT=yaml|json|md|rich|auto`, or `$XDG_CONFIG_HOME/threads-cli/config.yaml` (`display.output`).
- Shell completion: `threads completion bash|zsh|fish`.

### Python Library Usage

```python
from threads_cli import ArchiveStore, ThreadsClient, get_archive_db_path

client = ThreadsClient()

# Zero-login public read
detail = client.fetch_post("https://www.threads.com/@zuck/post/Dgps-VkkfXs")
print(detail.post.author.username, detail.post.text)

# Opt-in authenticated read + local FTS5 indexing
saved = client.fetch_saved(limit=15, pages=1)
with ArchiveStore(get_archive_db_path()) as store:
    store.upsert_groups(saved.groups, scope="saved")
    hits = store.search("agent", scope="saved")
```

### Compliance & Safety Notice

- `threads-cli` is an independent, unofficial open-source project and is not affiliated with Meta Platforms, Inc.
- It is strictly **read-only** and intended for personal reading, research, and backing up your own Saved/Liked collections.
- Do not use this tool for bulk scraping, automated engagement, spam, or bypassing platform access controls or security challenges.

---

## 中文

### 核心特性

- **默认 100% 零登录态公开读**：`profile`、`replies`、`reposts`、`post` 与默认 `search` 均无需任何个人账号登录态、无需桌面浏览器扩展、无需申请开发者 API Key。
- **按需「复用已有登录态」导出个人收藏与点赞（`saved` / `liked`）**：Meta 官方 Threads Graph API 未开放 Saved/Liked 接口。本工具提供显式、严格只读的本地登录态复用能力（`threads auth import` + `threads saved` / `threads liked`），首屏直接解析 SSR，翻页动态发现 Relay 查询。
- **本地 SQLite + FTS5 毫秒归档与增量水位线同步（`import-export` / `sync` / `find`）**：
  - `threads import-export <导出.zip|目录|json>`：零网络请求离线导入 Meta 官方导出包（`saved_threads.json`、`liked_threads.json`、`threads_and_replies.json`），内建 Meta UTF-8 Latin-1 双编码（mojibake）幂等解码，自动跳过私信（`messages/inbox/*`），并按 `code` 自动互补合并「收藏正文 + 点赞作者」。
  - `threads sync --scope saved,liked`：增量水位线同步——首屏 SSR 命中本地已存 `code` 立即早停不翻页，把日常风控压到最低。
  - `threads find "<关键词>"`：基于 SQLite FTS5 `trigram` + 短词混合检索，离线毫秒级检索中英文历史收藏与点赞（0 网络请求）。
- **严格只读与安全熔断**：不含任何发帖、点赞、回复、取消收藏等写操作；登录态请求强制最低节流间隔（`--delay >= 1.5s`）、页数上限与 Chrome TLS 指纹对齐（`curl_cffi>=0.15.0`）；遇 HTTP 401/403/429、`/login`、`/challenge`、人机验证或 GraphQL 限流即刻熔断报错，**严禁任何绕过逻辑**。
- **属主独占 XDG 凭证与归档隔离**：登录态默认存于 `$XDG_CONFIG_HOME/threads-cli/session.json`，归档库默认存于 `$XDG_DATA_HOME/threads-cli/archive.db`，均强制目录 `0700`、文件 `0600` 与 `O_NOFOLLOW` 防符号链接写入，全程零明文输出。
- **Agent 友好机读契约**：统一 `{ok, schema_version: "1", data, pagination?, error?}` 信封（见 [SCHEMA.md](./SCHEMA.md)），非 TTY 自动 YAML，支持 `-c/--compact` 省 Token 裁剪、`--json`、`--md`、`-o/--out` 与 `SKILL.md` / `doctor`。

### 手机网页搜索（免命令行）

[**搜 Threads 公开帖**](https://zou-handy.github.io/threads-cli/search.html)可以直接输入关键词，切换「综合」和「最新」，点「查看原帖」进入 Threads。无需登录或导入 ZIP。长句先查整句，未找到完整匹配时最多补搜两个关键词。网页会按帖子编号去重，核对正文并高亮命中片段。「完整匹配」排在「部分匹配」前面，选择「最新」时分别按时间排序。

**本机筛选**只在当前页已取回的候选帖里查找，也能找回未进入前两组的候选。输入 `"Claude Code" 闪退 -广告`，会同时查找短语和「闪退」，排除「广告」。支持单字、两字、常用简繁字、全半角、空格多词联搜和 `@作者`，本机归档也可使用。筛选不会联网。重新提交公开搜索、切换「综合 / 最新」或刷新页面会替换或清空这批临时结果。

提交的原句和补搜词会经[搜索服务](./search_service/)匿名发送给 Threads。每次查询最多取 12 条候选帖。核对时兼容大小写、常用简繁字及汉字之间的空格和常见标点。只能核对实际返回的正文，结果可能与登录后的 App 不同。

**本机归档**可单独导入个人导出包，离线检索收藏、点赞和原创。公开搜索不会读取导入文件或本地搜索记录。

- 在线入口：**[https://zou-handy.github.io/threads-cli/](https://zou-handy.github.io/threads-cli/)**（源码位于 [`web/`](./web)）
- 严格 CSP（`connect-src 'none'`、零外部 CDN、飞行模式可用）：浏览器原生流式解压 Meta 官方导出 ZIP，自动跳过私信 `messages/inbox/*`、幂等修复中文乱码、跨集合互补合并收藏与点赞，本地 IndexedDB 持久化并支持一键清空与「复制筛选结果给 AI（精简 Markdown）」。

<details>
<summary>手机图文教程：6 步导出官方 JSON ZIP（点击展开）</summary>

1. 打开 Threads App → 右上角菜单「设置」→ 顶部「Meta 账户」→「你的信息和权限」→「导出你的信息」（勿点最底部「应用连接」）。
2. 点「创建导出任务」→ 仅选 **Threads** 主页（自动进入「导出到设备 · 一次」）→ 务必把「格式」从默认 **HTML** 改为 **JSON** → 点「开始导出」（通常需等待约 5 分钟，可先切走等通知）。
3. 几分钟后回到「导出你的信息 → 当前动态」，点卡片下方的「下载」（确认两次）把 `.zip` 存到手机，直接导入上方离线网页，或用 `threads import-export <导出.zip>` 导入本地库。

<p>
  <img src="./web/assets/guide-step-1.webp" width="160" alt="步骤 1：设置 → Meta 账户" />
  <img src="./web/assets/guide-step-2.webp" width="160" alt="步骤 2：你的信息和权限 → 导出你的信息" />
  <img src="./web/assets/guide-step-3.webp" width="160" alt="步骤 3：仅选 Threads 主页" />
  <img src="./web/assets/guide-step-4.webp" width="160" alt="步骤 4：点击格式（默认 HTML）" />
  <img src="./web/assets/guide-step-5.webp" width="160" alt="步骤 5：改选 JSON 并开始导出" />
  <img src="./web/assets/guide-step-6.webp" width="160" alt="步骤 6：回到当前动态下载 ZIP" />
</p>

</details>

### 安装

```bash
# 推荐：uv tool 隔离安装
uv tool install threads-cli

# 或使用 pipx
pipx install threads-cli
```

### 快速上手

```bash
# 1. 公开零登录态读取（不接触本地登录态）
threads post "https://www.threads.com/@zuck/post/Dgps-VkkfXs"
threads profile zuck --limit 10
threads search "产品经理" --limit 10 --recent

# 2. 离线导入 Meta 官方导出包并毫秒检索（全程 0 网络请求、无需登录态）
threads import-export ~/Downloads/threads-export.zip
threads find "产品经理" --scope saved --limit 15
threads archive stats

# 3. 按需导入网页登录态以「复用已有登录态」（支持 JSON 数组 / storage_state / Netscape / Header / cURL / env）
threads auth import --file /path/to/exported-session.json
# 或经标准输入 / 系统剪切板静默导入（支持桌面剪贴板或设置 THREADS_CLI_CLIPBOARD_CMD）：
cat /path/to/exported-session.json | threads auth import -
threads auth import --from-clipboard
threads auth status && threads doctor

# 4. 只读拉取实时收藏/点赞，或增量水位线同步进本地库
threads saved --limit 15 --json
threads liked --limit 15 --md -o liked.md
threads sync --scope saved,liked --max-pages 3 --delay 1.5

# 5. 显式开启登录态搜索，或随时清除本地登录态
threads search "长尾关键词" --auth --limit 15
threads auth clear
```

### 语义搜索、重排与 AI 标签包（按需联网）

默认 `threads find` 是纯离线 FTS5 搜索。语义搜索与标签分类会复用 `archive.db` 中缓存的向量，但会向所选向量服务商发送数据：`find --semantic` 发送查询词与所选范围内未缓存的帖子文本，`tag` 还会发送分类原型。使用 `--provider ollama` 可全部留在本地。

```bash
# 基于缓存向量的余弦语义检索（默认 Gemini）
threads find "agent memory" --semantic --scope saved --limit 10 --json

# 第二阶段：用 POST /rerank 交叉编码器重排粗排候选
threads find "agent memory" --semantic --rerank --limit 10 --json

# 支持服务商：gemini | openai | siliconflow | ollama
threads find "本地语义检索" --semantic --provider ollama --model nomic-embed-text --json

# 零样本分类并导出网页版兼容的 AI 标签包
threads tag --scope all --dry-run --json
threads tag --scope saved -o threads_memory_tags.json --json
```

服务商密钥通过环境变量读取（`GEMINI_API_KEY` / `GOOGLE_API_KEY`、`OPENAI_API_KEY`、`SILICONFLOW_API_KEY`，重排使用 `RERANK_API_KEY`），不会打印或写入归档库。`threads tag --out <file>` 输出 `{"threads_memory_tags": {"分类名": ["postCode", ...]}}`，可被离线网页版的标签包解析器导入；`--categories-file` 支持自定义 JSON/YAML 分类原型，`--threshold` / `--margin` 控制分类严格度。完整参数见 `threads find --help` 与 `threads tag --help`。

### 合规与安全边界

- 本项目为独立开源工具，与 Meta / Threads 无官方关联。
- 工具严格限定为**只读**个人阅读与收藏备份用途，禁止用于高频批量抓取、自动化互动或绕过平台安全校验。
- 网页登录态等同于账号密码，请妥善保管本地 `0600` 文件，切勿提交到公开仓库或在云端共享环境中暴露。

## License

Apache-2.0 — see [LICENSE](./LICENSE).
