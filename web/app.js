/* Offline Threads Archive Web UI (zero network calls, IndexedDB persistence). */
(function () {
  "use strict";

  const Parser = window.ThreadsExportParser;
  const DB_NAME = "threads-cli-offline-archive";
  const DB_VERSION = 1;
  const STORE_POSTS = "posts";
  const STORE_META = "meta";
  const PAGE_SIZE = 50;

  const I18N = {
    zh: {
      appTitle: "Threads 离线搜藏",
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
        "点「创建导出任务」→ 仅选 Threads 主页 → 选「导出到设备」（或「导出到外部服务」绑定 Google Drive）→ 务必把「格式」从默认 HTML 改为 JSON（日期范围可改全部时间、画质选低）→ 开始导出。",
      guideStep3:
        "收到通知后下载 ZIP 到手机，回到本页点「选择导出 ZIP / JSON」，即可在飞行模式下本地秒搜。",
      guideGalleryHint: "左右滑动查看 5 步真机图示 · 点击可放大",
      guideShot1: "设置 → Meta 账户",
      guideShot2: "信息与权限 → 导出",
      guideShot3: "仅选 Threads 主页",
      guideShot4: "点「格式」(默认HTML)",
      guideShot5: "务必改选 JSON 保存",
      closeLightbox: "关闭",
      pickFile: "选择导出 ZIP / JSON",
      clearAll: "清空本地数据",
      dropHint:
        "支持 Meta 官方导出 .zip 或单独的 saved_threads.json / liked_threads.json / threads_and_replies.json（可拖拽至此）。",
      statTotal: "去重总帖",
      statSaved: "收藏",
      statLiked: "点赞",
      statThreads: "原创",
      searchPlaceholder: "搜索关键词或 @作者（支持简繁）…",
      scopeAll: "全部",
      scopeSaved: "收藏",
      scopeLiked: "点赞",
      scopeThreads: "原创",
      copyForAi: "复制筛选结果给 AI",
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
      openOriginal: "打开原帖 ↗",
      noTextMetaOnly: "（仅点赞元数据，官方导出未包含正文）",
      scopeLabel: { saved: "收藏", liked: "点赞", threads: "原创" },
    },
    en: {
      appTitle: "Threads Offline Search",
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
        "Tap Create export → select only your Threads profile → pick Export to device (or Export to external service for Google Drive) → switch Format from default HTML to JSON (optionally set Date range to All time and Low media quality) → Start export.",
      guideStep3:
        "Download the ZIP to your phone, return here, and tap Select Export ZIP / JSON — works even in airplane mode.",
      guideGalleryHint: "Swipe 5 visual steps · Tap any image to zoom",
      guideShot1: "Settings → Meta Account",
      guideShot2: "Permissions → Export",
      guideShot3: "Pick Threads profile",
      guideShot4: "Tap Format (default HTML)",
      guideShot5: "Select JSON & Save",
      closeLightbox: "Close",
      pickFile: "Select Export ZIP / JSON",
      clearAll: "Clear Local Data",
      dropHint:
        "Supports official Meta .zip exports or individual saved_threads.json / liked_threads.json / threads_and_replies.json files.",
      statTotal: "Unique",
      statSaved: "Saved",
      statLiked: "Liked",
      statThreads: "Authored",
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
      openOriginal: "Open Post ↗",
      noTextMetaOnly: "(Like metadata only — official Meta export omits caption text)",
      scopeLabel: { saved: "Saved", liked: "Liked", threads: "Authored" },
    },
  };

  let state = {
    lang: /^zh\b/i.test(navigator.language || "") ? "zh" : "en",
    posts: [],
    filtered: [],
    scope: "all",
    query: "",
    renderedCount: 0,
    lastSearchMs: 0,
    lastSummary: null,
  };

  const els = {
    webviewBanner: document.getElementById("webview-banner"),
    dismissWebview: document.getElementById("dismiss-webview"),
    langToggle: document.getElementById("lang-toggle"),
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
    searchInput: document.getElementById("search-input"),
    clearQueryBtn: document.getElementById("clear-query-btn"),
    scopeButtons: Array.from(document.querySelectorAll(".chip[data-scope]")),
    copyAiBtn: document.getElementById("copy-ai-btn"),
    downloadMdBtn: document.getElementById("download-md-btn"),
    resultMeta: document.getElementById("result-meta"),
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

  function updateStatsUi() {
    const posts = state.posts;
    if (posts.length === 0) {
      els.statsGrid.classList.add("hidden");
      els.clearDataBtn.classList.add("hidden");
      return;
    }
    let saved = 0, liked = 0, threads = 0;
    for (const p of posts) {
      if (p.scopes.includes("saved")) saved++;
      if (p.scopes.includes("liked")) liked++;
      if (p.scopes.includes("threads")) threads++;
    }
    els.statTotal.textContent = String(posts.length);
    els.statSaved.textContent = String(saved);
    els.statLiked.textContent = String(liked);
    els.statThreads.textContent = String(threads);
    els.statsGrid.classList.remove("hidden");
    els.clearDataBtn.classList.remove("hidden");
  }

  function buildPostCard(p) {
    const card = document.createElement("article");
    card.className = "post-card";

    const head = document.createElement("div");
    head.className = "post-head";

    const left = document.createElement("div");
    const authorEl = document.createElement("span");
    authorEl.className = "post-author";
    authorEl.textContent = p.username ? `@${p.username}` : "@unknown";
    left.appendChild(authorEl);
    if (p.timestamp) {
      const timeEl = document.createElement("span");
      timeEl.className = "post-time";
      timeEl.textContent = ` · ${p.timestamp}`;
      left.appendChild(timeEl);
    }

    const badges = document.createElement("div");
    badges.className = "post-badges";
    const labels = t("scopeLabel");
    for (const sc of p.scopes) {
      const tag = document.createElement("span");
      tag.className = `scope-tag scope-${sc}`;
      tag.textContent = labels[sc] || sc;
      badges.appendChild(tag);
    }

    head.appendChild(left);
    head.appendChild(badges);
    card.appendChild(head);

    const body = document.createElement("p");
    if (p.text) {
      body.className = "post-body";
      body.textContent = p.text;
    } else {
      body.className = "post-body muted";
      body.textContent = t("noTextMetaOnly");
    }
    card.appendChild(body);

    const foot = document.createElement("div");
    foot.className = "post-foot";
    const codeEl = document.createElement("span");
    codeEl.className = "post-code";
    codeEl.textContent = p.code;
    foot.appendChild(codeEl);

    if (p.url) {
      const link = document.createElement("a");
      link.className = "post-link";
      link.href = p.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = t("openOriginal");
      foot.appendChild(link);
    }
    card.appendChild(foot);
    return card;
  }

  let isAppendingMore = false;
  let pendingAutoLoadRaf = 0;
  let loadMoreObserver = null;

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

  function renderResults(appendMore) {
    const total = state.filtered.length;
    if (!appendMore) {
      cancelPendingAutoLoad();
      els.resultsList.textContent = "";
      state.renderedCount = 0;
    }

    const hasArchive = state.posts.length > 0;
    els.copyAiBtn.disabled = total === 0;
    els.downloadMdBtn.disabled = total === 0;

    if (!hasArchive) {
      els.resultMeta.textContent = "";
      els.loadMoreWrap.classList.add("hidden");
      syncLoadMoreObserver();
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = t("emptyNoArchive");
      els.resultsList.appendChild(empty);
      return;
    }

    if (total === 0) {
      els.resultMeta.textContent = t("resultMeta")(0, 0, state.lastSearchMs.toFixed(1));
      els.loadMoreWrap.classList.add("hidden");
      syncLoadMoreObserver();
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = t("emptyNoMatch");
      els.resultsList.appendChild(empty);
      return;
    }

    const nextEnd = Math.min(total, state.renderedCount + PAGE_SIZE);
    const frag = document.createDocumentFragment();
    for (let i = state.renderedCount; i < nextEnd; i++) {
      frag.appendChild(buildPostCard(state.filtered[i]));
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
      state.posts = hydrateSearchIndex(posts);
      state.lastSummary = summary;
      await savePostsToDb(state.posts, summary);
      updateStatsUi();
      runSearch();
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
    applyI18n();
  });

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
    }),
    runSearch,
    clearAll: handleClearAll,
  };

  // Boot
  detectInAppWebView();
  initLoadMoreObserver();
  applyI18n();
  loadPostsFromDb()
    .then(({ posts, summary }) => {
      if (posts.length > 0) {
        state.posts = hydrateSearchIndex(posts);
        state.lastSummary = summary;
        updateStatsUi();
        runSearch();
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
