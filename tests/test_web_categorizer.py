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

    # IndexedDB v4 isolated collections + overrides stores (re-importing posts must NEVER clear collections or overrides)
    assert "const DB_VERSION = 4;" in app_js
    assert 'const STORE_COLLECTIONS = "collections";' in app_js
    assert 'const STORE_OVERRIDES = "overrides";' in app_js
    save_fn = app_js.split("async function savePostsToDb", 1)[1].split("async function saveCollectionToDb", 1)[0]
    assert "STORE_COLLECTIONS" not in save_fn
    assert "STORE_OVERRIDES" not in save_fn
    save_col_fn = app_js.split("async function saveCollectionToDb", 1)[1].split("async function deleteCollectionFromDb", 1)[0]
    assert 'kind: "codes"' in save_col_fn and "codes: Array.isArray(col.codes)" in save_col_fn
    load_fn = app_js.split("async function loadPostsFromDb", 1)[1].split("async function clearDb", 1)[0]
    assert 'c.kind === "codes" && Array.isArray(c.codes)' in load_fn
    assert "STORE_OVERRIDES" in load_fn
    clear_fn = app_js.split("async function clearDb", 1)[1].split("function applyOverridesToPost", 1)[0]
    assert "STORE_COLLECTIONS" in clear_fn and "STORE_OVERRIDES" in clear_fn and ".clear()" in clear_fn

    # Service worker bumped to v11-6 with plain-language liked clarity + smart default saved tab
    assert 'const CACHE_NAME = "threads-cli-shell-v11-6";' in sw_js
    assert 'cache: "no-cache"' in sw_js
    assert "Threads 离线搜藏" not in index_html and "Threads 离线搜藏" not in app_js
    assert "文件管理" not in index_html and "文件管理" not in app_js
    assert "压缩包" not in index_html and "压缩包" not in app_js
    assert "File Manager" not in app_js and "Archives" not in app_js
    assert "手机型号" in index_html and "手机型号" in app_js and "Download folder" in app_js
    assert 'accept=".json,application/json,application/octet-stream,.txt"' in index_html
    assert "if (touchedIds.length === 1 && covered > 0)" in app_js
    assert "aiTagsZeroMatchToast" in app_js
    assert "function exportMarkdownFile(" in app_js
    assert "navigator.share({ files: [file] })" in app_js
    assert "maxItems: 150" in app_js and "maxTotalChars: 32000" in app_js
    assert "setSelectionRange(0, text.length)" in app_js
    assert "if (isInAppWebView()) {\n      if (execCommandCopySync(text, hostEl)) return true;" in app_js
    assert "shareRuntimeFailed = true;" in app_js
    assert "connect-src 'none'" in index_html
    assert "style-src 'self'" in index_html
    assert "style=" not in index_html
    assert not re.search(r"overflow-x:\s*hidden", styles_css)
    for fname in ("app.js", "parser.js", "sw.js"):
        src = (WEB_DIR / fname).read_text(encoding="utf-8")
        non_comment = "\n".join(line for line in src.splitlines() if not line.strip().startswith("//"))
        assert ".innerHTML" not in non_comment
        assert "document.write(" not in non_comment


def test_web_categorizer_precision_blacklist_and_high_purity_recall() -> None:
    """Verify #124 audit precision prescription: 0 false positives on blacklisted noise & accurate high-purity hits."""
    script = r"""
const P = require("./web/parser.js");

const falsePositiveGuards = {
  videoCallLens: P.classifyPostCategories({ text: "微信视频通话翻转镜头真的太搞笑了" }),
  hkDaily: P.classifyPostCategories({ text: "今天在香港街头听路人聊天觉得好有意思" }),
  taipeiMeme: P.classifyPostCategories({ text: "台湾台北街头的宣传车迷因笑死我" }),
  nyIdolSchedule: P.classifyPostCategories({ text: "她飞纽约参加活动路透也太美了吧" }),
  bossEfficiency: P.classifyPostCategories({ text: "和领导一起上厕所聊聊工作效率真是离谱" }),
  idolWishlist: P.classifyPostCategories({ text: "她把人生愿望清单念了一遍好感动" }),
  videoScript: P.classifyPostCategories({ text: "刷了半天原来这就是脚本摆拍啊" }),
  haidilaoIdol: P.classifyPostCategories({ text: "在海底捞吃火锅偶遇路人是什么体验" }),
  bbqOwner: P.classifyPostCategories({ text: "楼下烧烤摊摊主查出肺癌真的唏嘘" }),
  buildingWorker: P.classifyPostCategories({ text: "工地建筑工人这么辛苦却没人关心" }),
  ipadEating: P.classifyPostCategories({ text: "小朋友吃东西的时候不要老盯着 iPad 看" }),
  novelMetaphor: P.classifyPostCategories({ text: "现实永远比小说更抓马更魔幻" }),
  twoWeakConspiracy: P.classifyPostCategories({ text: "工作压力大，今天和同事聊了两句" }),
  recruitWeakOnly: P.classifyPostCategories({ text: "门口贴了张招聘女修理工的告示" }),
  highCognitionMeme: P.classifyPostCategories({ text: "网友又开始说这是高认知行为了笑死" }),
  // #152 native 3-category pitfall blacklist guards (0 false positives!)
  fenquanMoneyFp: P.classifyPostCategories({ text: "这帮吃播到底是怎么吸粉圈钱的" }),
  txtFileFp: P.classifyPostCategories({ text: "默认打开 txt 的编辑器终于换好了" }),
  aiShengtuFp: P.classifyPostCategories({ text: "质感拉满的生图效果真离谱" }),
  femaleTeamFp: P.classifyPostCategories({ text: "我们部门是全女团队氛围太好了" }),
  haiwangMemeFp: P.classifyPostCategories({ text: "他就是瓜圈老海王罢了" }),
  soulmateFp: P.classifyPostCategories({ text: "她真是我一辈子的灵魂伴侣" }),
  travelBreakupFp: P.classifyPostCategories({ text: "下船和旅友告别堪比分手" }),
  daYiReasonFp: P.classifyPostCategories({ text: "这事搞砸很大一个原因是沟通断层" }),
  daSanHospitalFp: P.classifyPostCategories({ text: "今天陪家人去了大三甲医院复查" }),
};

const recallHits = {
  threeWeakCareer: P.classifyPostCategories({ text: "在公司上班天天和同事一起打工牛马" }),
  gptTech: P.classifyPostCategories({ text: "用 GPT 写了个远程控制脚本太顺手了" }),
  vibeCodingTech: P.classifyPostCategories({ text: "周末试了 vibe coding 做小工具" }),
  appStoreTech: P.classifyPostCategories({ text: "新应用终于过审上架 App Store 了" }),
  baoyanCareer: P.classifyPostCategories({ text: "分享一下今年保研夏令营的准备经验" }),
  unemployedCareer: P.classifyPostCategories({ text: "大厂实习结束又遇到行业裁员失业焦虑" }),
  icedAmericanoFood: P.classifyPostCategories({ text: "早上先来一杯冰美式续命再点外卖" }),
  videoGameMedia: P.classifyPostCategories({ text: "周末在家打电子游戏通关了超爽" }),
  photographerDesign: P.classifyPostCategories({ text: "这位摄影师的胶片人像配色方案太高级" }),
  anxietyMind: P.classifyPostCategories({ text: "去做了心理咨询才发现这是躯体化与焦虑症" }),
  travelGuide: P.classifyPostCategories({ text: "整理了一份超全的日本出境游旅游攻略和订酒店心得" }),
  // #152 native 3-category recall hits (13 built-in total, zero meme category!)
  kpopStageCam: P.classifyPostCategories({ text: "爱豆这场回归舞台直拍镜头真的封神，柳智敏安可太绝" }),
  romanceFayou: P.classifyPostCategories({ text: "在脆上聊法友与回避型依恋的亲密关系边界" }),
  campusDorm: P.classifyPostCategories({ text: "早八选课抢课没抢到，回宿舍还遇上导员查寝" }),
  gradCareerNotCampus: P.classifyPostCategories({ text: "秋招研究生投简历每天刷面试经验" }),
};

console.log(JSON.stringify({
  builtinCount: P.BUILTIN_CATEGORIES.length,
  builtinIds: P.BUILTIN_CATEGORIES.map((c) => c.id),
  falsePositiveGuards,
  recallHits,
}));
"""
    data = _run_node(script)
    assert data["builtinCount"] == 13
    assert "kpop" in data["builtinIds"] and "romance" in data["builtinIds"] and "campus" in data["builtinIds"]
    assert "meme" not in data["builtinIds"]

    for k, cats in data["falsePositiveGuards"].items():
        assert cats == ["uncategorized"], f"expected uncategorized for {k}, got {cats}"

    hits = data["recallHits"]
    assert "career" in hits["threeWeakCareer"]
    assert "tech" in hits["gptTech"]
    assert "tech" in hits["vibeCodingTech"]
    assert "tech" in hits["appStoreTech"]
    assert "career" in hits["baoyanCareer"]
    assert "career" in hits["unemployedCareer"]
    assert "food" in hits["icedAmericanoFood"]
    assert "media" in hits["videoGameMedia"]
    assert "design" in hits["photographerDesign"]
    assert "mind" in hits["anxietyMind"]
    assert "travel" in hits["travelGuide"]
    assert hits["kpopStageCam"] == ["kpop"]  # hits kpop AND zero design FP from 镜头!
    assert "romance" in hits["romanceFayou"]
    assert "campus" in hits["campusDorm"]
    assert hits["gradCareerNotCampus"] == ["career"]  # 研究生 in weak -> career, NOT campus!


def test_web_ai_tag_pack_parser_and_import_inputs() -> None:
    """Verify threads_memory_tags parsing (Markdown fences, URL code extraction, dedup) & parseImportInputs support."""
    script = r"""
const P = require("./web/parser.js");

const fencedReply = [
  "好的！我已按你的收藏整理成 2 个分类：",
  "```json",
  JSON.stringify({
    threads_memory_tags: {
      "K-pop 舞台": [
        "C_CODE_1",
        "https://www.threads.com/@aespa_fan/post/C_CODE_2?xmt=AQF",
        "`C_CODE_1`",
        "   ",
      ],
      "  超长分类名称测试一二三四五六七八九十零一二三四五  ": [
        "https://www.threads.net/@campus_u/post/C_CODE_3",
      ],
      "空分类": [],
    },
  }, null, 2),
  "```",
  "直接复制粘贴导入即可！",
].join("\n");

const parsedFenced = P.parseAiTagPack(fencedReply);
const parsedBad = P.parseAiTagPack("hello world without schema");
const parsedEmpty = P.parseAiTagPack('{"threads_memory_tags": {"empty": []}}');

// Verify parseImportInputs recognizes standalone ai-tags.json without altering existing post text
const existing = [
  { code: "C_CODE_1", username: "u1", text: "original untouched text", scopes: ["saved"], takenAt: 1700000000, mediaUris: [] },
  { code: "C_CODE_2", username: "u2", text: "second post", scopes: ["saved"], takenAt: 1700000100, mediaUris: [] },
  { code: "C_CODE_3", username: "u3", text: "third post", scopes: ["saved"], takenAt: 1700000200, mediaUris: [] },
];
const fakeAiFile = {
  name: "ai-tags.json",
  text: async () => fencedReply,
};

(async () => {
  const imp = await P.parseImportInputs([fakeAiFile], existing);
  // Also test O(1) Set searchPosts with kind=codes customMatchedMap + union with builtin
  for (const p of imp.posts) {
    p._cats = P.classifyPostCategories(p);
    p._catMask = P.categoriesToMask(p._cats);
  }
  const customMap = new Map([["aitag:kpop", new Set(imp.aiTagCollections[0].codes)]]);
  const hitCodes = P.searchPosts(imp.posts, "", "all", new Set(["aitag:kpop"]), customMap).map((p) => p.code);
  console.log(JSON.stringify({
    parsedFenced,
    parsedBadOk: parsedBad.ok,
    parsedEmptyOk: parsedEmpty.ok,
    aiTagCount: imp.summary.aiTagCount,
    aiTagFiles: imp.summary.aiTagFiles,
    post1TextAfter: imp.posts.find((p) => p.code === "C_CODE_1").text,
    hitCodes: hitCodes.sort(),
  }));
})();
"""
    data = _run_node(script)
    pf = data["parsedFenced"]
    assert pf["ok"] is True
    assert len(pf["collections"]) == 2
    assert pf["collections"][0]["name"] == "K-pop 舞台"
    assert pf["collections"][0]["kind"] == "codes"
    assert pf["collections"][0]["codes"] == ["C_CODE_1", "C_CODE_2"]
    assert len(pf["collections"][1]["name"]) <= 24
    assert pf["collections"][1]["codes"] == ["C_CODE_3"]
    assert pf["totalCodes"] == 3
    assert data["parsedBadOk"] is False
    assert data["parsedEmptyOk"] is False
    assert data["aiTagCount"] == 2
    assert data["aiTagFiles"] == ["ai-tags.json"]
    assert data["post1TextAfter"] == "original untouched text"
    assert data["hitCodes"] == ["C_CODE_1", "C_CODE_2"]


def test_web_ai_tag_digest_markdown_compact_format() -> None:
    """Verify formatAiTagDigestMarkdown skips textless posts, embeds instructions & compresses single-line digests."""
    script = r"""
const P = require("./web/parser.js");

const longText = "这是一条非常长的第一行\n\n第二行带换行和   多余空格，" + "甲乙丙丁".repeat(60);
const posts = [
  { code: "C_TEXT_1", text: longText, scopes: ["saved"] },
  { code: "C_EMPTY_1", text: "", scopes: ["liked"] },
  { code: "C_BLANK_2", text: "   \n\t  ", scopes: ["liked"] },
  { code: "C_TEXT_2", text: "Claude + React\n本地离线工作流实践", scopes: ["saved", "liked"] },
];

const zhMd = P.formatAiTagDigestMarkdown(posts, { lang: "zh" });
const enMd = P.formatAiTagDigestMarkdown(posts, { lang: "en" });
const emptyMd = P.formatAiTagDigestMarkdown([{ code: "C_ONLY_LIKE", text: "" }], { lang: "zh" });

console.log(JSON.stringify({ zhMd, enMd, emptyMd }));
"""
    data = _run_node(script)
    zh_md = data["zhMd"]
    en_md = data["enMd"]
    assert data["emptyMd"] == ""

    assert "threads_memory_tags" in zh_md
    assert "4–10" in zh_md
    assert "共 2 条含正文记忆" in zh_md
    assert "C_EMPTY_1" not in zh_md and "C_BLANK_2" not in zh_md

    zh_item_lines = [ln for ln in zh_md.splitlines() if ln.startswith("- `")]
    assert len(zh_item_lines) == 2
    assert zh_item_lines[0].startswith("- `C_TEXT_1`: 这是一条非常长的第一行 第二行带换行和 多余空格，")
    # Digest body capped at <=160 chars (+ ellipsis)
    body1 = zh_item_lines[0].split("`: ", 1)[1]
    assert len(body1) <= 160 and body1.endswith("…")
    assert zh_item_lines[1] == "- `C_TEXT_2`: Claude + React 本地离线工作流实践"

    assert "threads_memory_tags" in en_md
    assert "Total 2 posts with text" in en_md
    assert len([ln for ln in en_md.splitlines() if ln.startswith("- `")]) == 2


def test_web_ai_digest_emoji_codepoint_slicing_and_iab_150_cap() -> None:
    """Verify 4-byte emoji at boundary 159 never produces lone UTF-16 surrogates, and safe copy caps <=150 & <=32000 chars."""
    script = r"""
const P = require("./web/parser.js");

// Place 4-byte emoji right at code-point index 158..162 so naive UTF-16 .slice(0, 159) would cut a surrogate pair in half
const emojiBoundaryText = "a".repeat(158) + "🚀🔥🎉✨💯" + "tail";
const emojiMd = P.formatAiTagDigestMarkdown([{ code: "C_EMOJI", text: emojiBoundaryText }], { lang: "zh" });

// Check for any lone UTF-16 high/low surrogate code unit
let hasLoneSurrogate = false;
for (let i = 0; i < emojiMd.length; i++) {
  const cu = emojiMd.charCodeAt(i);
  if (cu >= 0xd800 && cu <= 0xdbff) {
    const next = i + 1 < emojiMd.length ? emojiMd.charCodeAt(i + 1) : 0;
    if (next < 0xdc00 || next > 0xdfff) hasLoneSurrogate = true;
    else i++;
  } else if (cu >= 0xdc00 && cu <= 0xdfff) {
    hasLoneSurrogate = true;
  }
}

// 220 long posts (~160 chars each) -> safe clipboard cap must stay <=150 items AND <=32000 chars
const bigPosts = [];
for (let i = 0; i < 220; i++) {
  bigPosts.push({ code: "BIG_" + i, text: "这是一段测试长文本内容".repeat(20) + " 🚀" });
}
const capped150 = P.buildAiTagDigest(bigPosts, { lang: "zh", maxItems: 150, maxTotalChars: 32000 });

// Very dense 180 posts with 260-char lines (~46KB full) -> maxTotalChars=32000 must cap cleanly below 32000
const densePosts = [];
for (let i = 0; i < 180; i++) {
  densePosts.push({ code: "DENSE_" + i, text: "A".repeat(260) });
}
const capped32k = P.buildAiTagDigest(densePosts, { lang: "en", maxChars: 240, maxItems: 150, maxTotalChars: 32000 });

console.log(JSON.stringify({
  emojiLine: emojiMd.splitlines ? "" : emojiMd.split("\n").find((l) => l.startsWith("- `C_EMOJI`")),
  hasLoneSurrogate,
  capped150: { count: capped150.count, total: capped150.totalTextPosts, len: capped150.markdown.length, truncated: capped150.truncated },
  capped32k: { count: capped32k.count, total: capped32k.totalTextPosts, len: capped32k.markdown.length, truncated: capped32k.truncated },
}));
"""
    data = _run_node(script)
    assert data["hasLoneSurrogate"] is False
    assert "🚀…" in data["emojiLine"]
    assert data["capped150"]["count"] == 150
    assert data["capped150"]["total"] == 220
    assert data["capped150"]["truncated"] is True
    assert data["capped150"]["len"] <= 32000
    assert data["capped32k"]["count"] <= 150
    assert data["capped32k"]["count"] >= 100
    assert data["capped32k"]["truncated"] is True
    assert data["capped32k"]["len"] <= 32000


def test_web_post_overrides_curation_and_edit_preservation() -> None:
    """Verify (base ∪ addCats) \\ removeCats semantics, kick-out/pin/restore & custom category edit preservation."""
    script = r"""
const P = require("./web/parser.js");

const postTech = { code: "P_TECH", text: "Claude + React 前端架构笔记", scopes: ["saved"] };
const baseTech = P.classifyPostCategories(postTech); // ["tech"]

// 1. Kick out base "tech" -> effective becomes ["uncategorized"]
const ovKick = P.togglePostCategoryOverride("P_TECH", "tech", true, null);
const effAfterKick = P.applyBuiltinCategoryOverride(baseTech, ovKick);

// 2. Also manually pin "food" -> effective becomes ["food"]
const ovKickAndAdd = P.togglePostCategoryOverride("P_TECH", "food", false, ovKick);
const effAfterAdd = P.applyBuiltinCategoryOverride(baseTech, ovKickAndAdd);

// 3. Toggle "tech" back ON (restores base hit) & toggle "food" back OFF -> override becomes null (clean ledger!)
const ovRestoredTech = P.togglePostCategoryOverride("P_TECH", "tech", true, ovKickAndAdd);
const ovCleaned = P.togglePostCategoryOverride("P_TECH", "food", false, ovRestoredTech);

// 4. Custom category broad emoji "💙" false-positive kick-out survives editing terms on same col.id
const col = { id: "custom:karina", name: "Karina", kind: "terms", terms: ["Karina", "💙"] };
const fpPost = { code: "P_BLUE_FP", text: "今天大海真蓝 💙", scopes: ["saved"] };
const pinPost = { code: "P_PIN", text: "没有关键词但就是想归进这里", scopes: ["saved"] };
const baseFpHit = P.matchCustomCollection(fpPost, col.terms); // true
const ovFpKick = P.togglePostCategoryOverride(fpPost.code, col.id, baseFpHit, null);
const ovManualPin = P.togglePostCategoryOverride(pinPost.code, col.id, false, null);

// Edit col.terms in place keeping same col.id ("Karina 柳智敏 💙")
col.terms = P.parseCategoryTerms("Karina 柳智敏 💙");
const fpBaseAfterEdit = P.matchCustomCollection(fpPost, col.terms); // still true by broad 💙
const fpEffectiveAfterEdit = (fpBaseAfterEdit || ovFpKick.addCats.includes(col.id)) && !ovFpKick.removeCats.includes(col.id);
const pinBaseAfterEdit = P.matchCustomCollection(pinPost, col.terms); // false
const pinEffectiveAfterEdit = (pinBaseAfterEdit || ovManualPin.addCats.includes(col.id)) && !ovManualPin.removeCats.includes(col.id);

// 5. Normalization removes duplicates & enforces removeCats precedence over addCats
const normConflict = P.normalizePostOverride({
  code: "P_X",
  addCats: ["tech", "tech", "food", "uncategorized"],
  removeCats: ["tech", "tech"],
});

console.log(JSON.stringify({
  baseTech,
  ovKick,
  effAfterKick,
  effAfterAdd,
  ovCleaned,
  fpEffectiveAfterEdit,
  pinEffectiveAfterEdit,
  normConflict,
}));
"""
    data = _run_node(script)
    assert data["baseTech"] == ["tech"]
    assert data["ovKick"]["removeCats"] == ["tech"]
    assert data["effAfterKick"] == ["uncategorized"]
    assert data["effAfterAdd"] == ["food"]
    assert data["ovCleaned"] is None
    assert data["fpEffectiveAfterEdit"] is False
    assert data["pinEffectiveAfterEdit"] is True
    assert data["normConflict"]["addCats"] == ["food"]
    assert data["normConflict"]["removeCats"] == ["tech"]


def test_web_v11_6_liked_clarity_copy_and_first_import_default_scope() -> None:
    """Verify v11-6 removes programmer jargon, renders liked-only notice copy & smart-defaults first import to saved."""
    app_js = (WEB_DIR / "app.js").read_text(encoding="utf-8")
    index_html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    styles_css = (WEB_DIR / "styles.css").read_text(encoding="utf-8")
    parser_js = (WEB_DIR / "parser.js").read_text(encoding="utf-8")

    # 1. Zero programmer jargon ("元数据" / "Like metadata only")
    for text in (app_js, index_html, parser_js):
        assert "元数据" not in text
        assert "Like metadata only" not in text

    # 2. Plain-language ZH & EN copy for textless liked cards and liked-scope notice bar
    assert 'noTextMetaOnly: "官方导出的点赞记录不含正文，点右侧「原帖」查看"' in app_js
    assert 'noTextMetaOnly: "Official Meta like exports omit post text — tap Open to view"' in app_js
    assert (
        'likedScopeNotice: "Meta 官方导出包仅对「收藏 / 原创」附带正文；纯点赞仅含作者、时间与链接，支持搜 @作者、按月翻阅或点右侧跳原帖。"'
        in app_js
    )
    assert (
        'likedScopeNotice: "Official Meta exports include post text only for Saved & Authored items. Like-only rows support @author search, month jump, and opening the original post."'
        in app_js
    )
    assert 'id="liked-scope-notice"' in index_html
    assert ".liked-scope-notice {" in styles_css

    # 3. Verify first-import smart default logic & textless-liked detector directly in Node
    fn_block = app_js.split("function hasTextlessLikedPosts(posts)", 1)[1].split(
        "function syncLikedScopeNotice()", 1
    )[0]
    script = (
        "function hasTextlessLikedPosts(posts)"
        + fn_block
        + r"""
console.log(JSON.stringify({
  mixedRichSavedAndTextlessLiked: shouldDefaultToSavedOnFirstImport([
    { scopes: ["saved"], text: "有正文的收藏帖" },
    { scopes: ["liked"], text: "" },
  ]),
  savedMediaOnlyAndTextlessLiked: shouldDefaultToSavedOnFirstImport([
    { scopes: ["saved"], text: "", mediaUris: ["media/1.jpg"] },
    { scopes: ["liked"], text: "" },
  ]),
  savedOnlyNoLiked: shouldDefaultToSavedOnFirstImport([
    { scopes: ["saved"], text: "只有收藏" },
  ]),
  likedOnlyNoSaved: shouldDefaultToSavedOnFirstImport([
    { scopes: ["liked"], text: "" },
  ]),
  savedAndTextfulLiked: shouldDefaultToSavedOnFirstImport([
    { scopes: ["saved"], text: "收藏" },
    { scopes: ["liked"], text: "带正文的点赞" },
  ]),
  overlapOnlyNoPureLiked: shouldDefaultToSavedOnFirstImport([
    { scopes: ["saved", "liked"], text: "" },
    { scopes: ["saved"], text: "收藏正文" },
  ]),
  detectTextlessLikedTrue: hasTextlessLikedPosts([{ scopes: ["liked"], text: "" }]),
  detectTextlessLikedFalse: hasTextlessLikedPosts([{ scopes: ["liked"], text: "有正文" }]),
}));
"""
    )
    res = _run_node(script)
    assert res["mixedRichSavedAndTextlessLiked"] is True
    assert res["savedMediaOnlyAndTextlessLiked"] is True
    assert res["savedOnlyNoLiked"] is False
    assert res["likedOnlyNoSaved"] is False
    assert res["savedAndTextfulLiked"] is False
    assert res["overlapOnlyNoPureLiked"] is False
    assert res["detectTextlessLikedTrue"] is True
    assert res["detectTextlessLikedFalse"] is False

