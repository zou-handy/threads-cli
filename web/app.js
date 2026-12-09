/* Offline Threads Archive Web UI (zero network calls, IndexedDB persistence). */
(function () {
  "use strict";

  const Parser = window.ThreadsExportParser;
  const DB_NAME = "threads-cli-offline-archive";
  const DB_VERSION = 1;
  const STORE_POSTS = "posts";
  const STORE_META = "meta";
  const PAGE_SIZE = 50;
  const THEME_KEY = "threads-cli-theme";
  const LANG_KEY = "threads-cli-lang";
  const SPARK_DISMISS_KEY = "threads-cli-spark-dismissed";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const SCOPE_ICON = { saved: "i-bookmark", liked: "i-heart", threads: "i-pen" };

  const I18N = {
    zh: {
      appTitle: "Threads 离线搜藏",
      heroLoaded: "我的 Threads 回忆",
      offlineBadge: "100% 离线 · 零上传",
      appSubtitle: "在手机浏览器本地解析 Meta 官方导出 ZIP，毫秒检索收藏、点赞与原创帖。",
      cspLock: "CSP connect-src 'none' 网络已锁死",
      skipDm: "自动跳过私信 messages/inbox/*",
      fixMojibake: "自动修复 Meta 导出中文乱码",
      webviewTitle: "检测到内置浏览器",
      webviewDesc:
        "Threads / 微信 / Instagram 内嵌页面可能限制文件选择或本地存储。请点击右上角菜单，选择「在系统浏览器中打开」（Safari / Chrome / Edge）。",
      dismiss: "知道了",
      guideTitle: "手机图文教程：5 步导出官方 JSON ZIP",
      guideStep1:
        "打开 Threads App → 右上角菜单「设置」→ 顶部「Meta 账户」→「你的信息和权限」→「导出你的信息」（勿点最底部「应用连接」）。",
      guideStep2:
        "点「创建导出任务」→ 仅选 Threads 主页（自动进入「导出到设备 · 一次」）→ 务必把「格式」从默认 HTML 改为 JSON（日期范围可改全部时间、画质选低）→ 开始导出。",
      guideStep3:
        "收到通知后下载 ZIP 到手机，回到本页点「选择导出 ZIP / JSON」，即可在飞行模式下本地秒搜。",
      guideGalleryHint: "左右滑动查看 5 步真机图示 · 点击可放大",
      guideShot1: "设置 → Meta 账户",
      guideShot2: "信息与权限 → 导出",
      guideShot3: "仅选 Threads 主页",
      guideShot4: "点「格式」(默认HTML)",
      guideShot5: "务必改选 JSON 保存",
      closeLightbox: "关闭",
      importTitle: "把你的 Threads 回忆带回本地",
      pickFile: "选择导出 ZIP / JSON",
      clearAll: "清空本地数据",
      dropHint:
        "支持 Meta 官方导出 .zip 或单独的 saved_threads.json / liked_threads.json / threads_and_replies.json（可拖拽至此）。",
      statTotal: "条回忆",
      statSaved: "收藏",
      statLiked: "点赞",
      statThreads: "原创",
      statAuthors: "位作者",
      spanLine: (from, to, months) => `${from} — ${to} · 跨越 ${months} 个月`,
      searchPlaceholder: "搜索关键词或 @作者（支持简繁）…",
      scopeAll: "全部",
      scopeSaved: "收藏",
      scopeLiked: "点赞",
      scopeThreads: "原创",
      copyForAi: "复制给 AI",
      downloadMd: "导出 .md",
      loadMore: "加载更多",
      footerNote:
        "开源项目 threads-cli · 纯静态前端零后端 · 所有数据仅保存在当前浏览器 IndexedDB，随时可一键清空。",
      emptyNoArchive: "尚未导入数据。请选择 Meta 官方导出的 Threads ZIP 或 JSON 文件，所有解析均在本地完成。",
      emptyNoMatch: "当前筛选条件下没有匹配的帖子，试试更短的关键词或切换上方范围。",
      parsing: "正在本地离线解析 ZIP/JSON…",
      importDone: (s) =>
        `本地导入完成：共 ${s.totalPosts} 条去重帖子（收藏 ${s.counts.saved} · 点赞 ${s.counts.liked} · 原创 ${s.counts.threads} · 跨集合互补拼全 ${s.complementaryMerged} 条，已跳过 ${s.filesSkipped} 个辅助/私信文件）。`,
      importEmpty: "未在所选文件中识别到 Threads 导出数据（saved_threads.json / liked_threads.json / threads_and_replies.json）。",
      importErr: (msg) => `解析失败：${msg}`,
      clearedMsg: "已彻底清空浏览器本地 IndexedDB 归档数据。",
      copiedMsg: (n) => `已复制 ${n} 条精简 Markdown 结果，可直接粘贴给 AI。`,
      copyFailMsg: "系统剪切板受限，请改用「导出 .md」下载。",
      downloadedMsg: (n) => `已导出 ${n} 条记录为 Markdown 文件。`,
      resultMeta: (shown, total, ms) => `命中 ${total} 条（显示前 ${shown} 条）· 本地耗时 ${ms} ms`,
      openOriginal: "原帖",
      noTextMetaOnly: "（仅点赞元数据，官方导出未包含正文）",
      scopeLabel: { saved: "收藏", liked: "点赞", threads: "原创" },
      selfName: "我",
      monthLabel: (y, m) => `${y} 年 ${m} 月`,
      monthCount: (n) => `· ${n} 条`,
      undated: "未标注时间",
      agoThisMonth: "本月",
      agoMonths: (n) => `${n} 个月前`,
      agoYears: (n) => `${n} 年前`,
      postTime: (d) => `${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
      fullDate: (d) => `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`,
      sparkTitle: "往日拾遗",
      sparkOnThisDay: (n) => `${n} 年前的今天`,
      sparkThisMonth: (n) => `${n} 年前的这个月`,
      sparkFrom: (d, scope) => `来自 ${d.getFullYear()} 年 ${d.getMonth() + 1} 月的${scope}`,
      sparkUndated: (scope) => `随手翻到的一条${scope}`,
      sparkShuffle: "换一条",
      sparkDismiss: "收起往日拾遗",
      themeToDark: "切换到深色模式",
      themeToLight: "切换到浅色模式",
    },
    en: {
      appTitle: "Threads Offline Search",
      heroLoaded: "My Threads Memories",
      offlineBadge: "100% Offline · Local Only",
      appSubtitle: "Parse your official Meta Threads export ZIP directly in your mobile browser and search Saved, Liked, and authored posts in milliseconds.",
      cspLock: "CSP connect-src 'none' locked",
      skipDm: "Skips messages/inbox/* DMs",
      fixMojibake: "Auto-repairs Meta UTF-8 mojibake",
      webviewTitle: "In-App Browser Detected",
      webviewDesc:
        "In-app browsers (Threads, Instagram, WeChat) may restrict file picking or IndexedDB storage. Tap the top-right menu and choose Open in System Browser (Safari / Chrome / Edge).",
      dismiss: "Dismiss",
      guideTitle: "Visual Guide: Export Threads JSON ZIP (5 Steps)",
      guideStep1:
        "Open Threads → Settings → Meta Accounts Center → Your information and permissions → Export your information (not App connections at the bottom).",
      guideStep2:
        "Tap Create export → select only your Threads profile (locked to Export to device · Once) → switch Format from default HTML to JSON (optionally set Date range to All time and Low media quality) → Start export.",
      guideStep3:
        "Download the ZIP to your phone, return here, and tap Select Export ZIP / JSON — works even in airplane mode.",
      guideGalleryHint: "Swipe 5 visual steps · Tap any image to zoom",
      guideShot1: "Settings → Meta Account",
      guideShot2: "Permissions → Export",
      guideShot3: "Pick Threads profile",
      guideShot4: "Tap Format (default HTML)",
      guideShot5: "Select JSON & Save",
      closeLightbox: "Close",
      importTitle: "Bring your Threads memories home",
      pickFile: "Select Export ZIP / JSON",
      clearAll: "Clear Local Data",
      dropHint:
        "Supports official Meta .zip exports or individual saved_threads.json / liked_threads.json / threads_and_replies.json files.",
      statTotal: "memories",
      statSaved: "saved",
      statLiked: "liked",
      statThreads: "authored",
      statAuthors: "authors",
      spanLine: (from, to, months) => `${from} — ${to} · ${months} ${months === 1 ? "month" : "months"}`,
      searchPlaceholder: "Search keywords or @handle locally in ms…",
      scopeAll: "All",
      scopeSaved: "Saved",
      scopeLiked: "Liked",
      scopeThreads: "Authored",
      copyForAi: "Copy for AI (MD)",
      downloadMd: "Export .md",
      loadMore: "Load More",
      footerNote:
        "Open-source threads-cli · Zero-backend static page · All data stays inside your browser IndexedDB and can be wiped anytime.",
      emptyNoArchive: "No local archive yet. Pick your official Meta Threads export ZIP or JSON — 100% processed locally.",
      emptyNoMatch: "No archived posts match your current query or scope filter.",
      parsing: "Parsing ZIP/JSON locally offline…",
      importDone: (s) =>
        `Imported locally: ${s.totalPosts} unique posts (Saved ${s.counts.saved} · Liked ${s.counts.liked} · Authored ${s.counts.threads} · ${s.complementaryMerged} cross-merged, skipped ${s.filesSkipped} non-post/DM files).`,
      importEmpty: "No supported Threads export JSON found (saved_threads.json / liked_threads.json / threads_and_replies.json).",
      importErr: (msg) => `Import failed: ${msg}`,
      clearedMsg: "Cleared all local IndexedDB archive data.",
      copiedMsg: (n) => `Copied ${n} compact Markdown items for AI.`,
      copyFailMsg: "Clipboard blocked by browser; use Export .md instead.",
      downloadedMsg: (n) => `Downloaded ${n} items as Markdown.`,
      resultMeta: (shown, total, ms) => `${total} matches (showing ${shown}) · ${ms} ms offline`,
      openOriginal: "Open",
      noTextMetaOnly: "(Like metadata only — official Meta export omits caption text)",
      scopeLabel: { saved: "Saved", liked: "Liked", threads: "Authored" },
      selfName: "You",
      monthLabel: (y, m) => `${MONTHS_EN[m - 1]} ${y}`,
      monthCount: (n) => `· ${n} ${n === 1 ? "post" : "posts"}`,
      undated: "Undated",
      agoThisMonth: "This month",
      agoMonths: (n) => `${n} ${n === 1 ? "month" : "months"} ago`,
      agoYears: (n) => `${n} ${n === 1 ? "year" : "years"} ago`,
      postTime: (d) => `${MONTHS_EN[d.getMonth()]} ${d.getDate()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
      fullDate: (d) => `${MONTHS_EN[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
      sparkTitle: "Memory Spark",
      sparkOnThisDay: (n) => `${n} ${n === 1 ? "year" : "years"} ago today`,
      sparkThisMonth: (n) => `This month, ${n} ${n === 1 ? "yr" : "yrs"} ago`,
      sparkFrom: (d, scope) => `${scope} · ${MONTHS_EN[d.getMonth()]} ${d.getFullYear()}`,
      sparkUndated: (scope) => `A quiet ${scope.toLowerCase()} memory`,
      sparkShuffle: "Another",
      sparkDismiss: "Hide Memory Spark",
      themeToDark: "Switch to dark mode",
      themeToLight: "Switch to light mode",
    },
  };

  function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
  }

  function storageGet(store, key) {
    try {
      return window[store].getItem(key);
    } catch (_) {
      return null;
    }
  }

  function storageSet(store, key, value) {
    try {
      window[store].setItem(key, value);
    } catch (_) {
      /* storage blocked (private mode / in-app webview) — keep in-memory only */
    }
  }

  const savedLang = storageGet("localStorage", LANG_KEY);

  let state = {
    lang: savedLang === "zh" || savedLang === "en" ? savedLang : (/^zh\b/i.test(navigator.language || "") ? "zh" : "en"),
    posts: [],
    filtered: [],
    scope: "all",
    query: "",
    renderedCount: 0,
    lastSearchMs: 0,
    lastSummary: null,
    monthCounts: new Map(),
    sparkPost: null,
    sparkDismissed: storageGet("sessionStorage", SPARK_DISMISS_KEY) === "1",
  };

  const els = {
    webviewBanner: document.getElementById("webview-banner"),
    dismissWebview: document.getElementById("dismiss-webview"),
    langToggle: document.getElementById("lang-toggle"),
    themeToggle: document.getElementById("theme-toggle"),
    profileTitle: document.getElementById("profile-title"),
    profileSpan: document.getElementById("profile-span"),
    dropZone: document.getElementById("drop-zone"),
    fileInput: document.getElementById("file-input"),
    pickFileBtn: document.getElementById("pick-file-btn"),
    clearDataBtn: document.getElementById("clear-data-btn"),
    statusLine: document.getElementById("status-line"),
    statsGrid: document.getElementById("stats-grid"),
    statTotal: document.getElementById("stat-total"),
    statSaved: document.getElementById("stat-saved"),
    statLiked: document.getElementById("stat-liked"),
    statThreads: document.getElementById("stat-threads"),
    statAuthors: document.getElementById("stat-authors"),
    searchInput: document.getElementById("search-input"),
    clearQueryBtn: document.getElementById("clear-query-btn"),
    scopeButtons: Array.from(document.querySelectorAll(".tab[data-scope]")),
    copyAiBtn: document.getElementById("copy-ai-btn"),
    downloadMdBtn: document.getElementById("download-md-btn"),
    resultMeta: document.getElementById("result-meta"),
    spark: document.getElementById("memory-spark"),
    resultsList: document.getElementById("results-list"),
    loadMoreWrap: document.getElementById("load-more-wrap"),
    loadMoreBtn: document.getElementById("load-more-btn"),
    toast: document.getElementById("toast"),
    guideShotButtons: Array.from(document.querySelectorAll(".guide-shot-btn")),
    lightboxDialog: document.getElementById("lightbox-dialog"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxCaption: document.getElementById("lightbox-caption"),
    lightboxClose: document.getElementById("lightbox-close"),
  };

  // ---------- Theme (Light / Dark, persisted; defaults to OS preference) ----------

  function effectiveTheme() {
    const pinned = document.documentElement.getAttribute("data-theme");
    if (pinned === "light" || pinned === "dark") return pinned;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function syncThemeToggleLabel() {
    if (!els.themeToggle) return;
    const label = effectiveTheme() === "dark" ? t("themeToLight") : t("themeToDark");
    els.themeToggle.setAttribute("aria-label", label);
    els.themeToggle.setAttribute("title", label);
  }

  function initTheme() {
    const saved = storageGet("localStorage", THEME_KEY);
    if (saved === "light" || saved === "dark") {
      document.documentElement.setAttribute("data-theme", saved);
    }
    if (window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = () => syncThemeToggleLabel();
      if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
    }
  }

  function toggleTheme() {
    const next = effectiveTheme() === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    storageSet("localStorage", THEME_KEY, next);
    syncThemeToggleLabel();
  }

  // ---------- Small DOM helpers ----------

  function svgIcon(id, extraClass) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", extraClass ? `ic ${extraClass}` : "ic");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `#${id}`);
    svg.appendChild(use);
    return svg;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function postDate(p) {
    return p && p.takenAt > 0 ? new Date(p.takenAt * 1000) : null;
  }

  function monthKeyOf(p) {
    const d = postDate(p);
    return d ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}` : "undated";
  }

  function isSelfPost(p) {
    return p.username === "self" && Array.isArray(p.scopes) && p.scopes.includes("threads");
  }

  function displayName(p) {
    if (isSelfPost(p)) return t("selfName");
    return p.username ? `@${p.username}` : "@unknown";
  }

  // Build text with <mark> highlights using text nodes only (no innerHTML).
  function highlightTerms() {
    const q = String(state.query || "").trim().toLowerCase();
    if (!q) return [];
    const out = new Set();
    for (const raw of q.split(/\s+/)) {
      const term = raw.startsWith("@") ? raw.slice(1) : raw;
      if (!term) continue;
      out.add(term);
      if (Parser && typeof Parser.toTraditionalHint === "function") {
        const trad = Parser.toTraditionalHint(term).toLowerCase();
        if (trad && trad !== term) out.add(trad);
      }
    }
    return Array.from(out);
  }

  function appendHighlighted(parent, text, terms) {
    if (!terms.length) {
      parent.textContent = text;
      return;
    }
    const lower = text.toLowerCase();
    if (lower.length !== text.length) {
      parent.textContent = text;
      return;
    }
    const ranges = [];
    for (const term of terms) {
      let from = 0;
      while (from <= lower.length - term.length) {
        const idx = lower.indexOf(term, from);
        if (idx === -1) break;
        ranges.push([idx, idx + term.length]);
        from = idx + term.length;
      }
    }
    if (!ranges.length) {
      parent.textContent = text;
      return;
    }
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) {
        last[1] = Math.max(last[1], r[1]);
      } else {
        merged.push([r[0], r[1]]);
      }
    }
    let cursor = 0;
    for (const [s, e] of merged) {
      if (s > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, s)));
      parent.appendChild(el("mark", "", text.slice(s, e)));
      cursor = e;
    }
    if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
  }

  // ---------- Lightbox ----------

  const GUIDE_ASSET_RE = /^\.\/assets\/guide-step-[1-5]\.webp$/;

  function openGuideLightbox(btn) {
    const src = btn.getAttribute("data-src") || "";
    if (!GUIDE_ASSET_RE.test(src) || !els.lightboxDialog) return;
    const capKey = btn.getAttribute("data-caption-key") || "";
    const stepNum = btn.querySelector(".guide-shot-badge")?.textContent || "";
    const capText = (capKey && typeof t(capKey) === "string" ? t(capKey) : "") || "";
    els.lightboxImg.src = src;
    els.lightboxImg.alt = capText;
    els.lightboxCaption.textContent = stepNum ? `${stepNum}. ${capText}` : capText;
    if (typeof els.lightboxDialog.showModal === "function") {
      if (!els.lightboxDialog.open) els.lightboxDialog.showModal();
    } else {
      els.lightboxDialog.setAttribute("open", "");
    }
  }

  function closeGuideLightbox() {
    if (!els.lightboxDialog) return;
    if (typeof els.lightboxDialog.close === "function" && els.lightboxDialog.open) {
      els.lightboxDialog.close();
    } else {
      els.lightboxDialog.removeAttribute("open");
    }
  }

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 2600);
  }

  function t(key) {
    return (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
  }

  function applyI18n() {
    document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
    els.langToggle.textContent = state.lang === "zh" ? "EN" : "中文";
    for (const node of document.querySelectorAll("[data-i18n]")) {
      const k = node.getAttribute("data-i18n");
      const val = t(k);
      if (typeof val === "string") node.textContent = val;
    }
    for (const node of document.querySelectorAll("[data-i18n-placeholder]")) {
      const k = node.getAttribute("data-i18n-placeholder");
      const val = t(k);
      if (typeof val === "string") node.setAttribute("placeholder", val);
    }
    if (state.lastSummary) {
      els.statusLine.textContent = t("importDone")(state.lastSummary);
    }
    syncThemeToggleLabel();
    updateProfileSpan();
    renderResults(false);
  }

  function detectInAppWebView() {
    const ua = navigator.userAgent || "";
    if (/(Barcelona|Threads|Instagram|MicroMessenger|WeChat|FBAN|FBAV|Line\/|QQ\/)/i.test(ua)) {
      els.webviewBanner.classList.remove("hidden");
    }
  }

  // IndexedDB helpers
  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_POSTS)) {
          db.createObjectStore(STORE_POSTS, { keyPath: "code" });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function savePostsToDb(posts, summary) {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_POSTS, STORE_META], "readwrite");
      const postStore = tx.objectStore(STORE_POSTS);
      const metaStore = tx.objectStore(STORE_META);
      postStore.clear();
      for (const p of posts) {
        postStore.put({
          code: p.code,
          username: p.username,
          text: p.text,
          timestamp: p.timestamp,
          takenAt: p.takenAt,
          url: p.url,
          scopes: p.scopes,
        });
      }
      metaStore.put({ key: "summary", value: summary });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function loadPostsFromDb() {
    const db = await openDb();
    if (!db) return { posts: [], summary: null };
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_POSTS, STORE_META], "readonly");
      const postReq = tx.objectStore(STORE_POSTS).getAll();
      const metaReq = tx.objectStore(STORE_META).get("summary");
      tx.oncomplete = () => {
        db.close();
        const posts = (postReq.result || []).sort((a, b) => (b.takenAt || 0) - (a.takenAt || 0));
        const summary = metaReq.result ? metaReq.result.value : null;
        resolve({ posts, summary });
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function clearDb() {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_POSTS, STORE_META], "readwrite");
      tx.objectStore(STORE_POSTS).clear();
      tx.objectStore(STORE_META).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  function hydrateSearchIndex(posts) {
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      p._hay = `${p.username || ""} ${p.text || ""} ${p.code || ""}`.toLowerCase();
    }
    return posts;
  }

  // ---------- Memory profile header ----------

  function archiveSpan() {
    let min = 0;
    let max = 0;
    for (const p of state.posts) {
      const ts = p.takenAt || 0;
      if (ts <= 0) continue;
      if (!min || ts < min) min = ts;
      if (ts > max) max = ts;
    }
    if (!min) return null;
    const a = new Date(min * 1000);
    const b = new Date(max * 1000);
    const months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
    return {
      from: `${a.getFullYear()}.${pad2(a.getMonth() + 1)}`,
      to: `${b.getFullYear()}.${pad2(b.getMonth() + 1)}`,
      months,
    };
  }

  function updateProfileSpan() {
    const span = state.posts.length ? archiveSpan() : null;
    if (!span) {
      els.profileSpan.classList.add("hidden");
      els.profileSpan.textContent = "";
      return;
    }
    els.profileSpan.textContent = t("spanLine")(span.from, span.to, span.months);
    els.profileSpan.classList.remove("hidden");
  }

  function updateStatsUi() {
    const posts = state.posts;
    const loaded = posts.length > 0;
    els.dropZone.classList.toggle("is-loaded", loaded);
    els.profileTitle.setAttribute("data-i18n", loaded ? "heroLoaded" : "appTitle");
    els.profileTitle.textContent = t(loaded ? "heroLoaded" : "appTitle");
    updateProfileSpan();
    if (!loaded) {
      els.statsGrid.classList.add("hidden");
      els.clearDataBtn.classList.add("hidden");
      return;
    }
    let saved = 0, liked = 0, threads = 0;
    const authors = new Set();
    for (const p of posts) {
      if (p.scopes.includes("saved")) saved++;
      if (p.scopes.includes("liked")) liked++;
      if (p.scopes.includes("threads")) threads++;
      if (p.username && !isSelfPost(p)) authors.add(p.username.toLowerCase());
    }
    els.statTotal.textContent = String(posts.length);
    els.statSaved.textContent = String(saved);
    els.statLiked.textContent = String(liked);
    els.statThreads.textContent = String(threads);
    els.statAuthors.textContent = String(authors.size);
    els.statsGrid.classList.remove("hidden");
    els.clearDataBtn.classList.remove("hidden");
  }

  // ---------- Memory Spark (往日拾遗 / On This Day) ----------

  function sparkCandidates() {
    return state.posts.filter((p) => p.text && p.text.trim());
  }

  function pickInitialSpark() {
    const pool = sparkCandidates();
    if (!pool.length) return null;
    const now = new Date();
    const onThisDay = [];
    const thisMonth = [];
    const savedPool = [];
    for (const p of pool) {
      const d = postDate(p);
      if (d && d.getFullYear() < now.getFullYear() && d.getMonth() === now.getMonth()) {
        if (d.getDate() === now.getDate()) onThisDay.push(p);
        else thisMonth.push(p);
      }
      if (p.scopes.includes("saved")) savedPool.push(p);
    }
    const choose = (arr) => arr[Math.floor(Math.random() * arr.length)];
    if (onThisDay.length) return choose(onThisDay);
    if (thisMonth.length) return choose(thisMonth);
    if (savedPool.length) return choose(savedPool);
    return choose(pool);
  }

  function shuffleSpark() {
    const pool = sparkCandidates().filter((p) => p !== state.sparkPost);
    if (!pool.length) return;
    state.sparkPost = pool[Math.floor(Math.random() * pool.length)];
    renderSpark();
  }

  function sparkLabel(p) {
    const d = postDate(p);
    const labels = t("scopeLabel");
    const primaryScope = p.scopes.includes("threads") ? "threads" : p.scopes.includes("saved") ? "saved" : p.scopes[0];
    const scopeName = labels[primaryScope] || "";
    if (!d) return t("sparkUndated")(scopeName);
    const now = new Date();
    const years = now.getFullYear() - d.getFullYear();
    if (years >= 1 && d.getMonth() === now.getMonth()) {
      return d.getDate() === now.getDate() ? t("sparkOnThisDay")(years) : t("sparkThisMonth")(years);
    }
    return t("sparkFrom")(d, scopeName);
  }

  function renderSpark() {
    const p = state.sparkPost;
    const visible = !!p && state.posts.length > 0 && !String(state.query || "").trim() && !state.sparkDismissed;
    els.spark.textContent = "";
    els.spark.classList.toggle("hidden", !visible);
    if (!visible) return;

    const head = el("div", "spark-head");
    const eyebrow = el("span", "spark-eyebrow");
    eyebrow.appendChild(svgIcon("i-rewind"));
    eyebrow.appendChild(el("span", "spark-eyebrow-text", `${t("sparkTitle")} · ${sparkLabel(p)}`));
    head.appendChild(eyebrow);

    const actions = el("div", "spark-actions");
    const shuffleBtn = el("button", "spark-btn");
    shuffleBtn.type = "button";
    shuffleBtn.id = "spark-shuffle";
    shuffleBtn.appendChild(svgIcon("i-shuffle"));
    shuffleBtn.appendChild(el("span", "", t("sparkShuffle")));
    shuffleBtn.addEventListener("click", shuffleSpark);
    const closeBtn = el("button", "spark-btn spark-btn-icon");
    closeBtn.type = "button";
    closeBtn.id = "spark-dismiss";
    closeBtn.setAttribute("aria-label", t("sparkDismiss"));
    closeBtn.setAttribute("title", t("sparkDismiss"));
    closeBtn.appendChild(svgIcon("i-close"));
    closeBtn.addEventListener("click", () => {
      state.sparkDismissed = true;
      storageSet("sessionStorage", SPARK_DISMISS_KEY, "1");
      renderSpark();
    });
    actions.appendChild(shuffleBtn);
    actions.appendChild(closeBtn);
    head.appendChild(actions);
    els.spark.appendChild(head);

    els.spark.appendChild(el("p", "spark-body", p.text));

    const meta = el("div", "spark-meta");
    meta.appendChild(el("span", "spark-author", displayName(p)));
    const d = postDate(p);
    if (d) {
      const timeEl = el("time", "", t("fullDate")(d));
      timeEl.dateTime = d.toISOString();
      if (p.timestamp) timeEl.title = p.timestamp;
      meta.appendChild(timeEl);
    }
    if (p.url) {
      const link = el("a", "", `${t("openOriginal")} ↗`);
      link.href = p.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      meta.appendChild(link);
    }
    els.spark.appendChild(meta);
  }

  // ---------- Feed ----------

  function buildMonthGroup(key) {
    const section = el("section", "month-group");
    section.setAttribute("data-month", key);
    const divider = el("h2", "month-divider");
    const count = state.monthCounts.get(key) || 0;
    if (key === "undated") {
      divider.appendChild(el("span", "month-label", t("undated")));
    } else {
      const [ys, ms] = key.split("-");
      const y = Number(ys);
      const m = Number(ms);
      divider.appendChild(el("span", "month-label", t("monthLabel")(y, m)));
      const now = new Date();
      const diff = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m);
      let ago = "";
      if (diff === 0) ago = t("agoThisMonth");
      else if (diff >= 12) ago = t("agoYears")(Math.floor(diff / 12));
      else if (diff > 0) ago = t("agoMonths")(diff);
      divider.appendChild(el("span", "month-count", t("monthCount")(count)));
      if (ago) divider.appendChild(el("span", "month-ago", ago));
    }
    if (key === "undated") divider.appendChild(el("span", "month-count", t("monthCount")(count)));
    section.appendChild(divider);
    const list = el("div", "month-posts");
    section.appendChild(list);
    return { section, list };
  }

  function buildPostCard(p, terms) {
    const card = el("article", "post");
    card.setAttribute("data-code", p.code);

    const rail = el("div", "post-rail");
    const self = isSelfPost(p);
    const name = self ? t("selfName") : (p.username || "?");
    const avatar = el("span", self ? "avatar is-self" : `avatar tone-${hashString(String(p.username || "")) % 8}`);
    avatar.setAttribute("aria-hidden", "true");
    avatar.textContent = (Array.from(name)[0] || "?").toUpperCase();
    rail.appendChild(avatar);
    card.appendChild(rail);

    const main = el("div", "post-main");
    const head = el("div", "post-head");
    const authorEl = el("span", "post-author");
    if (self) {
      authorEl.textContent = displayName(p);
    } else {
      appendHighlighted(authorEl, displayName(p), terms);
    }
    head.appendChild(authorEl);
    const d = postDate(p);
    if (d || p.timestamp) {
      const timeEl = el("time", "post-time", d ? t("postTime")(d) : p.timestamp);
      if (d) timeEl.dateTime = d.toISOString();
      if (p.timestamp) timeEl.title = p.timestamp;
      head.appendChild(timeEl);
    }
    main.appendChild(head);

    const body = el("p", p.text ? "post-body" : "post-body muted");
    if (p.text) {
      appendHighlighted(body, p.text, terms);
    } else {
      body.textContent = t("noTextMetaOnly");
    }
    main.appendChild(body);

    const foot = el("div", "post-foot");
    const badges = el("div", "post-badges");
    const labels = t("scopeLabel");
    for (const sc of p.scopes) {
      const tag = el("span", `scope-tag scope-${sc}`);
      if (SCOPE_ICON[sc]) tag.appendChild(svgIcon(SCOPE_ICON[sc]));
      tag.appendChild(el("span", "", labels[sc] || sc));
      badges.appendChild(tag);
    }
    foot.appendChild(badges);

    const codeEl = el("span", "post-code", p.code);
    codeEl.title = p.code;
    foot.appendChild(codeEl);

    if (p.url) {
      const link = el("a", "post-link");
      link.href = p.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.appendChild(el("span", "", t("openOriginal")));
      link.appendChild(svgIcon("i-external"));
      foot.appendChild(link);
    }
    main.appendChild(foot);
    card.appendChild(main);
    return card;
  }

  let isAppendingMore = false;
  let pendingAutoLoadRaf = 0;
  let loadMoreObserver = null;
  let feedCursor = { key: null, list: null };

  function hasMoreResults() {
    return state.renderedCount < state.filtered.length;
  }

  function cancelPendingAutoLoad() {
    if (pendingAutoLoadRaf) {
      cancelAnimationFrame(pendingAutoLoadRaf);
      pendingAutoLoadRaf = 0;
    }
  }

  function syncLoadMoreObserver() {
    if (!loadMoreObserver) return;
    loadMoreObserver.unobserve(els.loadMoreWrap);
    if (hasMoreResults() && !els.loadMoreWrap.classList.contains("hidden")) {
      loadMoreObserver.observe(els.loadMoreWrap);
    }
  }

  function loadNextBatch() {
    if (isAppendingMore || !hasMoreResults()) return;
    isAppendingMore = true;
    try {
      renderResults(true);
    } finally {
      isAppendingMore = false;
    }
  }

  function initLoadMoreObserver() {
    if (typeof window.IntersectionObserver !== "function") return;
    loadMoreObserver = new IntersectionObserver(
      (entries) => {
        if (isAppendingMore || pendingAutoLoadRaf || !hasMoreResults()) return;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            pendingAutoLoadRaf = requestAnimationFrame(() => {
              pendingAutoLoadRaf = 0;
              loadNextBatch();
            });
            break;
          }
        }
      },
      { root: null, rootMargin: "240px 0px", threshold: 0 }
    );
  }

  function recomputeMonthCounts() {
    const counts = new Map();
    for (const p of state.filtered) {
      const k = monthKeyOf(p);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    state.monthCounts = counts;
  }

  function renderEmpty(iconId, text) {
    const empty = el("div", "empty-state");
    empty.appendChild(svgIcon(iconId));
    empty.appendChild(el("p", "", text));
    els.resultsList.appendChild(empty);
  }

  function renderResults(appendMore) {
    const total = state.filtered.length;
    if (!appendMore) {
      cancelPendingAutoLoad();
      els.resultsList.textContent = "";
      state.renderedCount = 0;
      feedCursor = { key: null, list: null };
      recomputeMonthCounts();
      renderSpark();
    }

    const hasArchive = state.posts.length > 0;
    els.copyAiBtn.disabled = total === 0;
    els.downloadMdBtn.disabled = total === 0;

    if (!hasArchive) {
      els.resultMeta.textContent = "";
      els.loadMoreWrap.classList.add("hidden");
      syncLoadMoreObserver();
      renderEmpty("i-archive", t("emptyNoArchive"));
      return;
    }

    if (total === 0) {
      els.resultMeta.textContent = t("resultMeta")(0, 0, state.lastSearchMs.toFixed(1));
      els.loadMoreWrap.classList.add("hidden");
      syncLoadMoreObserver();
      renderEmpty("i-search", t("emptyNoMatch"));
      return;
    }

    const terms = highlightTerms();
    const nextEnd = Math.min(total, state.renderedCount + PAGE_SIZE);
    const frag = document.createDocumentFragment();
    for (let i = state.renderedCount; i < nextEnd; i++) {
      const p = state.filtered[i];
      const key = monthKeyOf(p);
      if (key !== feedCursor.key || !feedCursor.list) {
        const group = buildMonthGroup(key);
        frag.appendChild(group.section);
        feedCursor = { key, list: group.list };
      }
      feedCursor.list.appendChild(buildPostCard(p, terms));
    }
    els.resultsList.appendChild(frag);
    state.renderedCount = nextEnd;

    els.resultMeta.textContent = t("resultMeta")(
      state.renderedCount,
      total,
      state.lastSearchMs.toFixed(1)
    );
    if (state.renderedCount < total) {
      els.loadMoreWrap.classList.remove("hidden");
    } else {
      els.loadMoreWrap.classList.add("hidden");
    }
    syncLoadMoreObserver();
  }

  function runSearch() {
    const t0 = performance.now();
    state.filtered = Parser.searchPosts(state.posts, state.query, state.scope);
    state.lastSearchMs = performance.now() - t0;
    renderResults(false);
    return {
      total: state.filtered.length,
      ms: state.lastSearchMs,
    };
  }

  function onArchiveLoaded(posts, summary) {
    state.posts = hydrateSearchIndex(posts);
    state.lastSummary = summary;
    state.sparkPost = pickInitialSpark();
    updateStatsUi();
    runSearch();
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    els.statusLine.textContent = t("parsing");
    els.statusLine.classList.remove("hidden");

    try {
      const { posts, summary } = await Parser.parseImportInputs(files, state.posts);
      if (summary.filesProcessed.length === 0) {
        els.statusLine.textContent = t("importEmpty");
        return;
      }
      onArchiveLoaded(posts, summary);
      await savePostsToDb(state.posts, summary);
      els.statusLine.textContent = t("importDone")(summary);
    } catch (err) {
      els.statusLine.textContent = t("importErr")(err && err.message ? err.message : String(err));
    } finally {
      els.fileInput.value = "";
    }
  }

  async function copyFilteredForAi() {
    if (state.filtered.length === 0) return;
    const md = Parser.formatCompactMarkdown(state.filtered, state.query, state.scope);
    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(md);
        copied = true;
      } catch (_) {
        copied = false;
      }
    }
    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = md;
        ta.setAttribute("readonly", "");
        ta.className = "sr-only";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch (_) {
        copied = false;
      }
    }
    showToast(copied ? t("copiedMsg")(state.filtered.length) : t("copyFailMsg"));
  }

  function downloadFilteredMd() {
    if (state.filtered.length === 0) return;
    const md = Parser.formatCompactMarkdown(state.filtered, state.query, state.scope);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `threads-archive-${state.scope}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t("downloadedMsg")(state.filtered.length));
  }

  async function handleClearAll() {
    await clearDb();
    state.posts = [];
    state.filtered = [];
    state.lastSummary = null;
    state.sparkPost = null;
    state.query = "";
    state.scope = "all";
    els.searchInput.value = "";
    els.clearQueryBtn.classList.add("hidden");
    for (const btn of els.scopeButtons) {
      const isAll = btn.getAttribute("data-scope") === "all";
      btn.classList.toggle("active", isAll);
      btn.setAttribute("aria-selected", isAll ? "true" : "false");
    }
    els.statusLine.textContent = t("clearedMsg");
    els.statusLine.classList.remove("hidden");
    updateStatsUi();
    renderResults(false);
    showToast(t("clearedMsg"));
  }

  // Event wiring
  els.dismissWebview.addEventListener("click", () => {
    els.webviewBanner.classList.add("hidden");
  });

  els.langToggle.addEventListener("click", () => {
    state.lang = state.lang === "zh" ? "en" : "zh";
    storageSet("localStorage", LANG_KEY, state.lang);
    applyI18n();
  });

  if (els.themeToggle) {
    els.themeToggle.addEventListener("click", toggleTheme);
  }

  els.pickFileBtn.addEventListener("click", () => els.fileInput.click());
  els.fileInput.addEventListener("change", (ev) => handleFiles(ev.target.files));

  els.dropZone.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    els.dropZone.classList.add("dragover");
  });
  els.dropZone.addEventListener("dragleave", () => {
    els.dropZone.classList.remove("dragover");
  });
  els.dropZone.addEventListener("drop", (ev) => {
    ev.preventDefault();
    els.dropZone.classList.remove("dragover");
    if (ev.dataTransfer && ev.dataTransfer.files) {
      handleFiles(ev.dataTransfer.files);
    }
  });

  els.searchInput.addEventListener("input", () => {
    state.query = els.searchInput.value;
    els.clearQueryBtn.classList.toggle("hidden", !state.query);
    runSearch();
  });

  els.clearQueryBtn.addEventListener("click", () => {
    state.query = "";
    els.searchInput.value = "";
    els.clearQueryBtn.classList.add("hidden");
    runSearch();
    els.searchInput.focus();
  });

  for (const btn of els.scopeButtons) {
    btn.addEventListener("click", () => {
      state.scope = btn.getAttribute("data-scope") || "all";
      for (const b of els.scopeButtons) {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      }
      runSearch();
    });
  }

  els.copyAiBtn.addEventListener("click", copyFilteredForAi);
  els.downloadMdBtn.addEventListener("click", downloadFilteredMd);
  els.loadMoreBtn.addEventListener("click", loadNextBatch);
  els.clearDataBtn.addEventListener("click", handleClearAll);

  for (const btn of els.guideShotButtons) {
    btn.addEventListener("click", () => openGuideLightbox(btn));
  }
  if (els.lightboxClose) {
    els.lightboxClose.addEventListener("click", closeGuideLightbox);
  }
  if (els.lightboxDialog) {
    els.lightboxDialog.addEventListener("click", (ev) => {
      if (ev.target === els.lightboxDialog) closeGuideLightbox();
    });
  }

  // Expose read-only test diagnostics hook (numeric/metadata only, no secrets)
  window.__threadsOfflineDebug = {
    getStats: () => ({
      totalPosts: state.posts.length,
      filteredCount: state.filtered.length,
      renderedCount: state.renderedCount,
      lastSearchMs: state.lastSearchMs,
      lastSummary: state.lastSummary,
      monthGroups: state.monthCounts.size,
      theme: effectiveTheme(),
      sparkVisible: !els.spark.classList.contains("hidden"),
    }),
    runSearch,
    clearAll: handleClearAll,
  };

  // Boot
  initTheme();
  detectInAppWebView();
  initLoadMoreObserver();
  applyI18n();
  loadPostsFromDb()
    .then(({ posts, summary }) => {
      if (posts.length > 0) {
        onArchiveLoaded(posts, summary);
        if (summary) {
          els.statusLine.textContent = t("importDone")(summary);
          els.statusLine.classList.remove("hidden");
        }
      }
    })
    .catch(() => {
      // IndexedDB unavailable in private mode; in-memory mode still works
    });
})();
