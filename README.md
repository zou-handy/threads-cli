# threads-cli

[![CI](https://github.com/zou-handy/threads-cli/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zou-handy/threads-cli/actions/workflows/ci.yml)
[![Python](https://img.shields.io/badge/python-%3E%3D3.10-blue.svg)](https://pypi.org/project/threads-cli/)
[![License](https://img.shields.io/badge/license-Apache--2.0-green.svg)](./LICENSE)

A read-only, terminal-first Meta Threads CLI and Python library for humans and AI agents (Claude Code, Cursor, Antigravity, MCP): read public profiles, posts, replies, reposts, and search with **zero login by default**, plus **opt-in local session reuse** for exporting your own personal Saved collection — structured YAML/JSON/Markdown output with Chrome-aligned TLS fingerprinting.

[English](#english) | [中文](#中文)

---

## English

### Highlights

- **Zero-Login Public Default**: `profile`, `replies`, `reposts`, `post`, and default `search` work completely anonymously via SSR + public Relay queries — no account credentials, no browser extension, and no API key required.
- **Opt-In Personal Saved Export (`saved`)**: Meta's official Threads Graph API does not expose Saved/Bookmarks endpoints. `threads-cli` adds an explicit, strictly read-only session-reuse path (`threads auth import` + `threads saved`) that reads your own `/saved` collection from first-screen SSR and gently paginates via dynamic Relay query discovery.
- **Read-Only & Fail-Closed Compliance**: Zero write/mutation endpoints (no auto-posting, liking, replying, or unsaving). Authenticated requests enforce minimum pacing (`--delay >= 1.5s`), page caps, Chrome-aligned TLS/UA (`curl_cffi>=0.15.0`), and immediate circuit-breakers on HTTP 401/403/429, `/login`, `/challenge`, CAPTCHA interstitials, or GraphQL rate limits — **never attempts bypass**.
- **Owner-Only XDG Secret Hygiene**: Local sessions live at `$XDG_CONFIG_HOME/threads-cli/session.json` (default `~/.config/threads-cli/session.json`) written atomically via `O_CREAT | O_EXCL | O_NOFOLLOW` with `0700` directory and `0600` file permissions. Neither CLI output nor exception messages ever emit plaintext tokens.
- **Agent-First Structured Output**: Unified `{ok, schema_version: "1", data, pagination?, error?}` envelope ([SCHEMA.md](./SCHEMA.md)). Non-TTY stdout automatically defaults to YAML; use `--json`, `--yaml`, `--md`, `-c/--compact`, and `-o/--out` for scripts and LLM workflows.
- **Python Library API**: Lazy PEP 562 top-level exports (`ThreadsClient`, typed dataclasses, serializers, exceptions) with fast CLI cold start.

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

# Public keyword search (auto-handles logged-out index hints; use --recent for latest)
threads search "Claude Code" --limit 10
threads search "AI" --recent --json
```

### Opt-In Session Reuse (Personal Saved Export & Authenticated Search)

Only needed when accessing your own `/saved` collection or running `search --auth`. Public commands never read your local session file.

```bash
# 1. Import an exported threads.com web session silently (JSON array, storage_state, Netscape, Header, cURL, or env)
threads auth import --file /path/to/exported-session.json
# Or pipe from stdin (zero shell-history exposure):
pbpaste | threads auth import -
# Or read directly from system clipboard (pbpaste / wl-paste / xclip / xsel / powershell / rsh-clip):
threads auth import --from-clipboard

# 2. Verify sanitized metadata, expiry dates, and 0600 permissions (never prints secrets)
threads auth status
threads doctor

# 3. Export your personal Saved posts (read-only; first ~20 items need only 1 GET)
threads saved --limit 15
threads saved --limit 15 --json
threads saved --limit 30 --pages 2 --delay 2.0 --md -o saved.md
threads saved --limit 15 -c --yaml

# 4. Opt-in authenticated search
threads search "long tail query" --auth --limit 15

# 5. Remove stored local session anytime
threads auth clear
```

### Output Modes & Shell Completion

- Interactive TTY defaults to Rich tables/panels.
- Non-TTY pipes automatically emit YAML (override via `OUTPUT=yaml|json|rich|auto`).
- Explicit flags: `--json`, `--yaml`, `--md` (on list commands), `-c/--compact` (token-efficient projection), `-o/--out <path>`.
- Shell completion: `threads completion bash|zsh|fish`.

### Python Library Usage

```python
from threads_cli import ThreadsClient

client = ThreadsClient()

# Zero-login public read
detail = client.fetch_post("https://www.threads.com/@zuck/post/Dgps-VkkfXs")
print(detail.post.author.username, detail.post.text)

# Opt-in authenticated read (uses ~/.config/threads-cli/session.json)
saved = client.fetch_saved(limit=10, pages=1)
for group in saved.groups:
    print(group.items[0].code, group.items[0].text[:80])
```

### Compliance & Safety Notice

- `threads-cli` is an independent, unofficial open-source project and is not affiliated with Meta Platforms, Inc.
- It is strictly **read-only** and intended for personal reading, research, and backing up your own Saved collection.
- Do not use this tool for bulk scraping, automated engagement, spam, or bypassing platform access controls or security challenges.

---

## 中文

### 核心特性

- **默认 100% 零登录态公开读**：`profile`、`replies`、`reposts`、`post` 与默认 `search` 均无需任何个人账号登录态、无需桌面浏览器扩展、无需申请开发者 API Key，直接基于公开 SSR 与 Relay 查询结构化输出。
- **按需「复用已有登录态」导出个人收藏（`saved`）**：Meta 官方 Threads Graph API 未开放 Saved/书签接口。本工具提供显式、严格只读的本地登录态复用能力（`threads auth import` + `threads saved`），优先通过单次 SSR GET 读取首屏收藏，并支持动态发现翻页查询。
- **严格只读与安全熔断**：不包含任何发帖、点赞、回复、取消收藏等写操作接口；登录态请求强制最低节流间隔（`--delay >= 1.5s`）、页数上限与 Chrome TLS 指纹对齐（`curl_cffi>=0.15.0`）；一旦遇到 HTTP 401/403/429、`/login`、`/challenge`、人机验证或 GraphQL 限流即刻熔断报错，**严禁任何绕过逻辑**。
- **属主独占 XDG 凭证隔离**：本地登录态默认保存在 `$XDG_CONFIG_HOME/threads-cli/session.json`（即 `~/.config/threads-cli/session.json`），采用 `O_CREAT | O_EXCL | O_NOFOLLOW` 原子写入，强制目录 `0700`、文件 `0600`。所有命令输出与报错均绝不回显明文凭证。
- **Agent 友好机读契约**：统一 `{ok, schema_version: "1", data, pagination?, error?}` 信封格式（见 [SCHEMA.md](./SCHEMA.md)）；非 TTY 管道自动输出 YAML，支持 `--json`、`--yaml`、`--md`、`-c/--compact` 省 Token 裁剪与 `-o/--out` 落盘，并附带 `SKILL.md` 与 `doctor` 体检。

### 安装

```bash
# 推荐：uv tool 隔离安装
uv tool install threads-cli

# 或使用 pipx
pipx install threads-cli
```

源码开发安装：

```bash
git clone https://github.com/zou-handy/threads-cli.git
cd threads-cli
uv sync --extra dev
```

安装后同时提供 `threads` 与 `threads-cli` 两个命令行入口。

### 快速上手

```bash
# 1. 公开零登录态读取（不接触本地登录态）
threads post "https://www.threads.com/@zuck/post/Dgps-VkkfXs"
threads profile zuck --limit 10
threads search "产品经理" --limit 10 --recent

# 2. 按需导入网页登录态以「复用已有登录态」（支持 JSON 数组 / storage_state / Netscape / Header / cURL / env）
threads auth import --file /path/to/exported-session.json
# 或从剪切板 / 标准输入静默导入（全程零明文输出）：
threads auth import --from-clipboard
cat /path/to/exported-session.json | threads auth import -

# 3. 脱敏核验登录态与环境（仅显示键名、域名、有效期与 0600 权限）
threads auth status
threads doctor

# 4. 只读导出个人 Saved 收藏（首屏 ~20 条仅 1 次 GET）
threads saved --limit 15 --json
threads saved --limit 20 --md -o saved.md
threads saved --limit 15 -c --yaml

# 5. 显式开启登录态搜索（突破未登录热门词白名单）
threads search "长尾关键词" --auth --limit 15

# 6. 随时清除本地登录态文件
threads auth clear
```

### 合规与安全边界

- 本项目为独立开源工具，与 Meta / Threads 无官方关联。
- 工具严格限定为**只读**个人阅读与收藏备份用途，禁止用于高频批量抓取、自动化互动或绕过平台安全校验。
- 网页登录态等同于账号密码，请妥善保管本地 `0600` 文件，切勿提交到公开仓库或在云端共享环境中暴露。

## License

Apache-2.0 — see [LICENSE](./LICENSE).
