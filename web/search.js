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
      placeholder: "输入关键词或一句话", official: "去 Threads 搜", open: "查看原帖",
      notice: "原句和补搜词会发给搜索服务和 Threads，不读取归档。",
      start: "输入一句话试试。先查整句，未命中时最多补搜两个关键词。",
      offline: "公开搜索需要联网。你可以返回本机归档离线搜索。",
      full: "完整匹配", partial: "部分匹配", noFull: "返回的正文里没有完整原句。",
      looking: word => "正在补搜「" + word + "」…",
      tried: words => "已补搜「" + words.join("」「") + "」",
      loading: "正在搜索公开帖…", empty: "未找到公开帖，试试更短的关键词。",
      busy: "搜索过于频繁，请稍后再试。", error: "暂时无法获取结果，请稍后重试。",
      count: (n) => n + " 条公开帖", media: "在 Threads 查看媒体内容",
    },
    en: {
      title: "Public posts", back: "Archive", submit: "Search", lang: "中", top: "Top", recent: "Recent",
      placeholder: "Keyword or phrase", official: "Search on Threads", open: "View post",
      notice: "Searches and follow-up keywords go to the search service and Threads. Your archive stays offline.",
      start: "Try a phrase. If it isn’t found, we try up to two keywords.",
      offline: "Public search is offline. You can still search your local archive.",
      full: "Full matches", partial: "Partial matches", noFull: "No returned post contained the entire phrase.",
      looking: word => "Also searching for “" + word + "”…",
      tried: words => "Also searched for “" + words.join("”, “") + "”",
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
  let spec = null;
  let extra = [];
  let groups = { full: [], partial: [] };

  function resetResults() {
    spec = null;
    extra = [];
    groups = { full: [], partial: [] };
  }

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function renderPost({ post, ranges }) {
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
    const text = node("p", "");
    text.dir = "auto";
    let cursor = 0;
    for (const [from, to] of ranges) {
      text.append(post.text.slice(cursor, from), node("mark", post.text.slice(from, to)));
      cursor = to;
    }
    text.append(post.text ? post.text.slice(cursor) : messages[lang].media);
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
    const total = groups.full.length + groups.partial.length;
    const loading = state === "loading";
    let status = state === "count" ? t.count(total) : t[state];
    if (loading && extra.length) status = t.looking(extra[extra.length - 1]);
    byId("status").textContent = status;
    official.hidden = !query || loading || state === "offline";
    if (!official.hidden) {
      const url = new URL("https://www.threads.com/search");
      url.searchParams.set("q", query);
      if (recent) url.searchParams.set("filter", "recent");
      official.href = url.href;
    }
    posts.setAttribute("aria-busy", String(loading));
    posts.replaceChildren();
    if (extra.length && !loading && (state === "count" || state === "empty")) {
      posts.append(node("p", t.tried(extra), "public-tried"));
    }
    if (!total) return;
    if (!spec.terms.length) {
      posts.append(...groups.full.map(renderPost));
      return;
    }
    for (const type of ["full", "partial"]) {
      const hits = groups[type];
      if (!hits.length && (type === "partial" || loading)) continue;
      const section = node("section", "", "public-group");
      section.dataset.match = type;
      const title = node("h2", t[type]);
      title.append(node("span", String(hits.length)));
      section.append(title);
      if (!hits.length) section.append(node("p", t.noFull, "public-hint"));
      section.append(...hits.map(renderPost));
      posts.append(section);
    }
  }

  function validPost(p) {
    return p && typeof p.user === "string" && /^[a-zA-Z0-9_.]{1,64}$/.test(p.user) &&
      typeof p.code === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(p.code) &&
      typeof p.text === "string" && typeof p.time === "string";
  }

  async function search(q) {
    if (!q) {
      field.value = "";
      field.focus();
      return;
    }
    if (current) current.abort();
    query = q;
    resetResults();
    if (navigator.onLine === false) {
      current = null;
      state = "offline";
      draw();
      return;
    }
    const controller = new AbortController();
    current = controller;
    spec = PublicPhrase.plan(q);
    state = "loading";
    draw();
    field.blur();
    const timeout = setTimeout(() => controller.abort(), 36000);
    const candidates = [];
    try {
      // One shared deadline, no parallel requests or retries. Only a successful
      // response without a full match permits the next keyword lookup.
      for (const term of [spec.q, ...spec.extra]) {
        if (term !== spec.q) {
          extra.push(term);
          draw();
        }
        const response = await fetch(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ q: term, recent }), credentials: "omit", cache: "no-store",
          referrerPolicy: "no-referrer", redirect: "error", signal: controller.signal,
        });
        if (current !== controller) return;
        if (response.status === 429) {
          state = "busy";
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (current !== controller) return;
        if (!Array.isArray(data.posts)) throw new Error();
        candidates.push(...data.posts.slice(0, 12).filter(validPost));
        groups = PublicPhrase.group(candidates, spec, recent);
        if (groups.full.length) break;
      }
      state = groups.full.length || groups.partial.length ? "count" : "empty";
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
    resetResults();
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
    if (!current && !groups.full.length && !groups.partial.length) { state = "offline"; draw(); }
  });
  draw();
  if (initial) {
    field.value = initial;
    search(initial);
  }
})();
