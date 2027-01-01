// Public search has a dedicated document. No archive scripts, files or IndexedDB.
(() => {
  "use strict";
  const endpoint = "https://threads-search-zou-handy.vercel.app/api/search";
  const byId = (id) => document.getElementById(id);
  const field = byId("public-keyword");
  const posts = byId("posts");
  const official = byId("official");
  const messages = {
    zh: {
      title: "搜公开帖", back: "本机归档", submit: "搜索", lang: "EN", top: "综合", recent: "最新",
      placeholder: "输入话题或关键词", official: "去 Threads 搜", open: "查看原帖",
      notice: "公开搜索会把提交的关键词发给搜索服务和 Threads，不读取本机归档。",
      start: "输入关键词即可搜索 Threads，无需登录或导入 ZIP。",
      offline: "公开搜索需要联网。你可以返回本机归档离线搜索。",
      loading: "正在搜索公开帖…", empty: "未找到公开帖，试试更短的关键词。",
      busy: "搜索过于频繁，请稍后再试。", error: "暂时无法获取结果，请稍后重试。",
      count: (n) => n + " 条公开帖", media: "在 Threads 查看媒体内容",
    },
    en: {
      title: "Public posts", back: "Archive", submit: "Search", lang: "中", top: "Top", recent: "Recent",
      placeholder: "Topic or keyword", official: "Search on Threads", open: "View post",
      notice: "Submitted keywords go to the search service and Threads. Your archive stays local.",
      start: "Search public Threads posts without logging in or importing a ZIP.",
      offline: "Public search is offline. You can still search your local archive.",
      loading: "Searching public posts…", empty: "No public posts found. Try a shorter query.",
      busy: "Too many searches. Please try again later.", error: "Search is unavailable. Please try again later.",
      count: (n) => n + (n === 1 ? " public post" : " public posts"), media: "View media on Threads",
    },
  };
  let lang = /^zh\b/i.test(navigator.language) ? "zh" : "en";
  let initial = "";
  try {
    const theme = localStorage.getItem("threads-cli-theme");
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    const saved = localStorage.getItem("threads-cli-lang");
    if (saved === "zh" || saved === "en") lang = saved;
    if (location.hash === "#submit") initial = sessionStorage.getItem("threads-public-pending") || "";
    sessionStorage.removeItem("threads-public-pending");
  } catch (_) { /* WebViews may block storage. The search form still works. */ }
  // When the browser blocks tab storage, prefill a fragment but do not
  // auto-submit a query from an external link.
  if (location.hash.startsWith("#q=")) {
    field.value = new URLSearchParams(location.hash.slice(1)).get("q").slice(0, 100);
  }
  if (location.hash) history.replaceState(null, "", location.pathname);

  let state = navigator.onLine ? "start" : "offline";
  let recent = false;
  let current = null;
  let query = "";
  let items = [];

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function renderPost(post) {
    const row = document.createElement("article");
    row.className = "public-post";
    const avatar = node("span", post.user[0].toUpperCase(), "public-avatar");
    avatar.setAttribute("aria-hidden", "true");
    const body = node("div", "", "public-content");
    const heading = node("div", "", "public-author");
    heading.append(node("strong", "@" + post.user));
    const date = new Date(post.time.replace(" ", "T").replace(" UTC", ":00Z"));
    if (Number.isFinite(date.getTime())) {
      const timestamp = node("time", date.toLocaleDateString(lang === "zh" ? "zh-CN" : "en", {
        month: "short", day: "numeric", year: "numeric",
      }));
      timestamp.dateTime = date.toISOString();
      heading.append(timestamp);
    }
    const text = node("p", post.text || messages[lang].media);
    text.dir = "auto";
    const link = node("a", messages[lang].open);
    link.href = "https://www.threads.com/@" + post.user + "/post/" + post.code;
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    body.append(heading, text, link);
    row.append(avatar, body);
    return row;
  }

  function draw() {
    const t = messages[lang];
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
    document.title = t.title + " · Threads";
    for (const id of ["title", "back", "submit", "lang", "top", "recent", "notice", "official"]) {
      byId(id).textContent = t[id];
    }
    field.placeholder = t.placeholder;
    field.setAttribute("aria-label", t.title);
    byId("top").setAttribute("aria-pressed", String(!recent));
    byId("recent").setAttribute("aria-pressed", String(recent));
    byId("status").textContent = state === "count" ? t.count(items.length) : t[state];
    official.hidden = !query || state === "loading" || state === "offline";
    if (!official.hidden) {
      const url = new URL("https://www.threads.com/search");
      url.searchParams.set("q", query);
      if (recent) url.searchParams.set("filter", "recent");
      official.href = url.href;
    }
    posts.setAttribute("aria-busy", String(state === "loading"));
    posts.replaceChildren(...items.map(renderPost));
  }

  async function search(q) {
    if (!q) {
      field.value = "";
      field.focus();
      return;
    }
    if (current) current.abort();
    query = q;
    items = [];
    if (navigator.onLine === false) {
      current = null;
      state = "offline";
      draw();
      return;
    }
    const controller = new AbortController();
    current = controller;
    state = "loading";
    draw();
    field.blur();
    const timeout = setTimeout(() => controller.abort(), 26000);
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q, recent }), credentials: "omit", cache: "no-store",
        referrerPolicy: "no-referrer", redirect: "error", signal: controller.signal,
      });
      if (response.status === 429) {
        if (current === controller) state = "busy";
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (current !== controller) return;
      if (!Array.isArray(data.posts)) throw new Error();
      items = data.posts.slice(0, 12).filter(p => p && typeof p.user === "string" &&
        /^[a-zA-Z0-9_.]{1,64}$/.test(p.user) && typeof p.code === "string" &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(p.code) && typeof p.text === "string" && typeof p.time === "string");
      // Timestamps are fixed-width UTC strings, e.g. 2026-12-23 19:36 UTC.
      if (recent) items.sort((a, b) => b.time.localeCompare(a.time));
      state = items.length ? "count" : "empty";
    } catch (_) {
      if (current === controller) state = navigator.onLine ? "error" : "offline";
    } finally {
      clearTimeout(timeout);
      if (current === controller) {
        current = null;
        draw();
      }
    }
  }

  byId("public-form").addEventListener("submit", event => {
    event.preventDefault();
    if (state !== "loading" || field.value.trim() !== query) search(field.value.trim());
  });
  field.addEventListener("input", () => {
    if (!query || field.value.trim() === query) return;
    if (current) current.abort();
    current = null;
    query = "";
    items = [];
    state = navigator.onLine ? "start" : "offline";
    draw();
  });
  for (const id of ["top", "recent"]) {
    byId(id).addEventListener("click", () => {
      if (recent === (id === "recent")) return;
      recent = id === "recent";
      if (query) search(query);
      else draw();
    });
  }
  byId("lang").addEventListener("click", () => {
    lang = lang === "zh" ? "en" : "zh";
    try { localStorage.setItem("threads-cli-lang", lang); } catch (_) { /* optional */ }
    draw();
  });
  window.addEventListener("online", () => {
    if (state === "offline") { state = "start"; draw(); }
  });
  window.addEventListener("offline", () => {
    if (!current && !items.length) { state = "offline"; draw(); }
  });
  draw();
  if (initial) {
    field.value = initial;
    search(initial);
  }
})();
