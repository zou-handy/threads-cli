"""Regression tests for the v12 offline Threads Persona / Receipt engine & BYO-AI prompt sanitizer."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB_DIR = REPO_ROOT / "web"


def _run_node(script: str) -> dict:
    node = shutil.which("node")
    if not node:
        pytest.skip("node runtime not installed")
    proc = subprocess.run(
        [node, "-e", script],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout.strip())


def test_web_persona_honest_denominators_drift_and_small_archive_fallback() -> None:
    script = r"""
const R = require("./web/persona.js");

// 1. Small/moderate archive (only 3 posts, 1 textless like -> denominator must be 2, no drift, no NaN)
const small = [
  { code: "s1", username: "lin_notes", text: "Claude + React 工作流实战笔记", takenAt: 1796810400, scopes: ["saved", "liked"] },
  { code: "s2", username: "chef_tw", text: "京都拉面与手冲咖啡厅探店", takenAt: 1796724000, scopes: ["saved"] },
  { code: "s3", username: "silent_u", text: "", takenAt: 1796637600, scopes: ["liked"] },
];
const pSmall = R.computePersonaProfile(small);

// 2. 120+ day archive with 25 early design posts -> 25 later tech posts (triggers drift!)
const base = 1755000000;
const driftPosts = [];
for (let i = 0; i < 25; i++) {
  driftPosts.push({
    code: `d1_${i}`,
    username: "studio_design",
    text: "Figma 极简排版字体配色与交互设计灵感分享",
    takenAt: base + i * 86400 * 2,
    scopes: ["saved"],
  });
}
for (let i = 0; i < 25; i++) {
  driftPosts.push({
    code: `d2_${i}`,
    username: "ai_engineer",
    text: "Claude + DeepSeek 大模型开源代码与前端架构实践",
    takenAt: base + 86400 * 145 + i * 86400 * 2,
    scopes: ["saved", "liked"],
  });
}
const pDrift = R.computePersonaProfile(driftPosts);

// 3. Creator handle masking modes
const maskDemo = {
  masked: R.formatHandleByMode("lin_notes", "masked"),
  hidden: R.formatHandleByMode("lin_notes", "hidden"),
  full: R.formatHandleByMode("lin_notes", "full"),
};

console.log(JSON.stringify({ pSmall, pDrift, maskDemo }));
"""
    data = _run_node(script)
    ps = data["pSmall"]
    assert ps["totalPosts"] == 3
    assert ps["textPostsCount"] == 2  # excludes textless like from topic denominator!
    assert ps["drift"] is None
    assert ps["archetype"]["zh"] and ps["archetype"]["en"]
    assert ps["clock"]["lateNightPct"] >= 0

    pd = data["pDrift"]
    assert pd["textPostsCount"] == 50
    assert pd["milestones"]["spanDays"] >= 120
    assert pd["drift"] is not None
    assert pd["drift"]["fromId"] == "design"
    assert pd["drift"]["toId"] == "tech"
    assert pd["drift"]["deltaPct"] >= 50

    assert data["maskDemo"] == {"masked": "@l***", "hidden": "", "full": "@lin_notes"}


def test_web_persona_byo_ai_prompt_cap_sanitization_and_no_fake_rank() -> None:
    script = r"""
const R = require("./web/persona.js");

const posts = [];
for (let i = 0; i < 16; i++) {
  posts.push({
    code: `p${i}`,
    username: `real_creator_${i}`,
    text: `联络 @private_user_${i} 邮箱 secret${i}@corp.test 链接 https://private.example.com/u/${i} 手机 1380013800${i} Claude React 前端架构与京都拉面探店超长复盘内容`.repeat(3),
    takenAt: 1796810400 - i * 3600 * 5,
    scopes: i % 2 === 0 ? ["saved", "liked"] : ["saved"],
  });
}
const profile = R.computePersonaProfile(posts);
const excluded = new Set(profile.keywords.length > 0 ? [profile.keywords[0].key] : []);

const zhStatsOnly = R.buildAiRoastPrompt(profile, { lang: "zh", includeSnippets: false, excludedKeywords: excluded, posts });
const zhWithSnippets = R.buildAiRoastPrompt(profile, { lang: "zh", includeSnippets: true, excludedKeywords: excluded, posts });
const enWithSnippets = R.buildAiRoastPrompt(profile, { lang: "en", includeSnippets: true, excludedKeywords: excluded, posts });
const snippetSample = R.sanitizeSnippet("DM @alice_123 via alice@foo.bar https://x.test/a 123456789 hello world", 70);

console.log(JSON.stringify({
  excludedLabel: profile.keywords[0]?.label || "",
  zhStatsOnly,
  zhWithSnippets,
  enWithSnippets,
  snippetSample,
}));
"""
    data = _run_node(script)
    for key in ("zhStatsOnly", "zhWithSnippets", "enWithSnippets"):
        prompt = data[key]
        assert 200 <= len(prompt) <= 2000
        # Zero real creator handles, emails, URLs, or phone numbers
        assert "@real_creator_" not in prompt
        assert "@private_user_" not in prompt
        assert "@corp.test" not in prompt
        assert "https://private.example.com" not in prompt
        assert "1380013800" not in prompt
        # Zero fabricated global percentile rankings
        assert "击败" not in prompt
        assert "beat " not in prompt.lower()

    assert "匿名抽样短句" not in data["zhStatsOnly"]
    assert "匿名抽样短句" in data["zhWithSnippets"]
    assert "Anonymized Sample Snippets" in data["enWithSnippets"]
    if data["excludedLabel"]:
        kw_line = [ln for ln in data["zhStatsOnly"].splitlines() if "个人高频词印" in ln]
        if kw_line:
            assert data["excludedLabel"] not in kw_line[0]

    snip = data["snippetSample"]
    assert len(snip) <= 70
    assert "@alice_123" not in snip
    assert "alice@foo.bar" not in snip
    assert "https://x.test" not in snip
    assert "123456789" not in snip


def test_web_v12_security_sw_and_ios_share_invariants() -> None:
    persona_js = (WEB_DIR / "persona.js").read_text(encoding="utf-8")
    app_js = (WEB_DIR / "app.js").read_text(encoding="utf-8")
    index_html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    styles_css = (WEB_DIR / "styles.css").read_text(encoding="utf-8")
    sw_js = (WEB_DIR / "sw.js").read_text(encoding="utf-8")

    # SW v12 caches persona.js
    assert 'const CACHE_NAME = "threads-cli-shell-v12";' in sw_js
    assert '"./persona.js"' in sw_js
    assert '<script src="./persona.js"></script>' in index_html

    # Never pass text or url alongside files in navigator.share (iOS Safari loses Save Image)
    assert "navigator.share({ files: [file] })" in app_js

    # Zero private DM / following reads & strict CSP / zero XSS / zero style= / zero overflow-x:hidden
    assert "messages/" not in persona_js
    assert "personal_information" not in persona_js
    assert "following.json" not in persona_js
    assert "connect-src 'none'" in index_html
    assert "style=" not in index_html
    assert not re.search(r"overflow-x:\s*hidden", styles_css)
    for fname in ("persona.js", "app.js", "parser.js", "sw.js"):
        src = (WEB_DIR / fname).read_text(encoding="utf-8")
        non_comment = "\n".join(line for line in src.splitlines() if not line.strip().startswith("//"))
        assert ".innerHTML" not in non_comment
        assert "document.write(" not in non_comment
