"""Regression tests for the offline web categorization engine & IndexedDB v3 isolation."""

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


def test_web_categorizer_multi_signal_and_boundaries() -> None:
    script = r"""
const P = require("./web/parser.js");

const cases = {
  asciiFalsePositive: P.classifyPostCategories({ text: "He said check my email on the train" }),
  multiTechDesign: P.classifyPostCategories({
    text: "Using Claude and Figma to build a design system with React https://github.com/example/ui",
  }),
  tradFoodTravel: P.classifyPostCategories({ text: "東京自由行攻略！這家拉麵餐廳超好吃" }),
  tradCareerTech: P.classifyPostCategories({ text: "軟體工程師面試履歷復盤與職場成長" }),
  domainOnlyFood: P.classifyPostCategories({ text: "Bookmark https://tabelog.com/tokyo/A1301/" }),
  hashtagOnlyFood: P.classifyPostCategories({ text: "今天超開心 #咖啡 #探店" }),
  colloquialUncat: P.classifyPostCategories({ text: "笑死哈哈哈真的破防了" }),
  emptyUncat: P.classifyPostCategories({ text: "" }),
  financeStrong: P.classifyPostCategories({ text: "美股 ETF 定投复利与独立开发出海变现" }),
  toolsStrong: P.classifyPostCategories({ text: "Notion 与 Obsidian 双链知识管理工作流" }),
  mediaStrong: P.classifyPostCategories({ text: "年度電影影評與豆瓣書單 https://letterboxd.com/film/x" }),
  mindStrong: P.classifyPostCategories({ text: "心理学书摘：停止精神内耗与建立亲密关系边界感" }),
  lifeStrong: P.classifyPostCategories({ text: "秋季极简穿搭 OOTD 与防晒护肤平替开箱" }),
};

const posts = [
  { code: "p1", username: "a", text: "東京自由行攻略", scopes: ["saved"] },
  { code: "p2", username: "b", text: "拉麵和手沖咖啡廳必吃", scopes: ["saved"] },
  { code: "p3", username: "c", text: "Claude 前端架構實戰", scopes: ["saved", "liked"] },
  { code: "p4", username: "d", text: "笑死哈哈哈", scopes: ["liked"] },
];
for (const p of posts) {
  p._hay = `${p.username} ${p.text} ${p.code}`.toLowerCase();
  p._normHay = P.toSimplifiedNorm(p._hay);
  p._cats = P.classifyPostCategories(p);
  p._catMask = P.categoriesToMask(p._cats);
}

const unionFoodTravel = P.searchPosts(posts, "", "all", new Set(["food", "travel"]), new Map()).map((p) => p.code);
const customTerms = P.parseCategoryTerms("东京, 咖啡厅");
const customSet = new Set(posts.filter((p) => P.matchCustomCollection(p, customTerms)).map((p) => p.code));
const customMap = new Map([["custom:jp", customSet]]);
const customFiltered = P.searchPosts(posts, "", "saved", new Set(["custom:jp"]), customMap).map((p) => p.code);

console.log(JSON.stringify({ cases, unionFoodTravel, customFiltered }));
"""
    data = _run_node(script)
    cases = data["cases"]
    assert cases["asciiFalsePositive"] == ["uncategorized"]
    assert sorted(cases["multiTechDesign"]) == ["design", "tech"]
    assert sorted(cases["tradFoodTravel"]) == ["food", "travel"]
    assert sorted(cases["tradCareerTech"]) == ["career", "tech"]
    assert cases["domainOnlyFood"] == ["food"]
    assert cases["hashtagOnlyFood"] == ["food"]
    assert cases["colloquialUncat"] == ["uncategorized"]
    assert cases["emptyUncat"] == ["uncategorized"]
    assert "finance" in cases["financeStrong"]
    assert "tools" in cases["toolsStrong"]
    assert "media" in cases["mediaStrong"]
    assert "mind" in cases["mindStrong"]
    assert "life" in cases["lifeStrong"]
    assert all(1 <= len(v) <= 2 for v in cases.values())
    assert data["unionFoodTravel"] == ["p1", "p2"]
    assert data["customFiltered"] == ["p1", "p2"]


def test_web_idb_v3_collections_isolation_and_security_invariants() -> None:
    app_js = (WEB_DIR / "app.js").read_text(encoding="utf-8")
    index_html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    styles_css = (WEB_DIR / "styles.css").read_text(encoding="utf-8")
    sw_js = (WEB_DIR / "sw.js").read_text(encoding="utf-8")

    # IndexedDB v3 isolated collections store (re-importing posts must NEVER clear collections)
    assert "const DB_VERSION = 3;" in app_js
    assert 'const STORE_COLLECTIONS = "collections";' in app_js
    save_fn = app_js.split("async function savePostsToDb", 1)[1].split("async function saveCollectionToDb", 1)[0]
    assert "STORE_COLLECTIONS" not in save_fn
    clear_fn = app_js.split("async function clearDb", 1)[1].split("function hydrateSearchIndex", 1)[0]
    assert "STORE_COLLECTIONS" in clear_fn and ".clear()" in clear_fn

    # Service worker versioned & strict CSP / zero XSS / zero overflow-x:hidden cheat
    assert re.search(r'const CACHE_NAME = "threads-cli-shell-v\d+";', sw_js)
    assert "connect-src 'none'" in index_html
    assert "style-src 'self'" in index_html
    assert "style=" not in index_html
    assert not re.search(r"overflow-x:\s*hidden", styles_css)
    for fname in ("app.js", "parser.js", "sw.js"):
        src = (WEB_DIR / fname).read_text(encoding="utf-8")
        non_comment = "\n".join(line for line in src.splitlines() if not line.strip().startswith("//"))
        assert ".innerHTML" not in non_comment
        assert "document.write(" not in non_comment
