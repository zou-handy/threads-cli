// Public search has a dedicated document. No archive scripts, files or IndexedDB.
(() => {
  "use strict";
  const endpoint = "https://threads-search-zou-handy.vercel.app/api/search";
  const byId = (id) => document.getElementById(id);
  const field = byId("public-keyword");
  const refine = byId("refine-keyword");
  const posts = byId("posts");
  const official = byId("official");
  const messages = {
    zh: {
      title: "搜公开帖", back: "本机归档", submit: "搜索", lang: "EN", top: "综合", recent: "最新",
      refineTitle: "本机筛选", refinePlaceholder: "只查这批结果，不联网",
      refineHelp: '空格联搜 · “完整短语” · -排除词 · @作者',
      filtered: (count, total) => "本机命中 " + count + " / " + total + " 条",
      noLocal: "本批没有符合条件的帖子。清空筛选可恢复原结果。",
      other: "其他候选中命中", related: "平台推荐 · 正文未命中",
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
      refineTitle: "Filter locally", refinePlaceholder: "Within results · offline",
      refineHelp: 'All terms · “phrase” · -exclude · @author',
      filtered: (count, total) => count + " of " + total + " on device",
      noLocal: "No local match. Clear the filter to restore the original results.",
      other: "Matches in other candidates", related: "Other results from Threads",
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
  let batch = new Map();
  const prepared = new WeakMap();

  function localHit(hit, terms) {
    const { post } = hit;
    if (!prepared.has(post)) prepared.set(post, LocalSearch.index(post.text, post.user));
    if (!LocalSearch.matches(prepared.get(post), terms)) return null;
    const ranges = LocalSearch.ranges(post.text, terms);
    return { post, ranges: ranges.length ? ranges : hit.ranges,
      authorRanges: LocalSearch.ranges(post.user, terms, true) };
  }

  function filteredGroups(terms) {
    const result = { full: [], partial: [], other: [], related: [] };
    const seen = new Set();
    for (const type of ["full", "partial"]) {
      for (const hit of groups[type]) {
        seen.add(hit.post.code);
        const found = terms.length ? localHit(hit, terms) : hit;
        if (found) result[hit.exact === undefined ? "related" : type].push(found);
      }
    }
    // A filter can recover other candidates that did not match the online phrase.
    if (terms.length) {
      for (const post of batch.values()) {
        if (seen.has(post.code)) continue;
        const hit = localHit({ post, ranges: [] }, terms);
        if (hit) result.other.push(hit);
      }
    }
    return result;
  }

  function resetResults() {
    refine.value = "";
    batch = new Map();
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

  function highlight(parent, text, ranges) {
    let cursor = 0;
    for (const [from, to] of ranges) {
      parent.append(text.slice(cursor, from), node("mark", text.slice(from, to)));
      cursor = to;
    }
    parent.append(text.slice(cursor));
  }

  function renderPost({ post, ranges, authorRanges = [] }) {
    const row = document.createElement("article");
    row.className = "public-post";
    const avatar = node("span", post.user[0].toUpperCase(), "public-avatar");
    avatar.setAttribute("aria-hidden", "true");
    const body = node("div", "", "public-content");
    const heading = node("div", "", "public-author");
    const handle = node("strong", "@");
    highlight(handle, post.user, authorRanges);
    heading.append(handle);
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
    highlight(text, post.text || messages[lang].media, ranges);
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
    const loading = state === "loading";
    byId("refine").hidden = loading || !batch.size;
    byId("refine-title").textContent = t.refineTitle;
    byId("refine-help").textContent = t.refineHelp;
    refine.placeholder = t.refinePlaceholder;
    const terms = LocalSearch.parse(refine.value);
    const shown = filteredGroups(terms);
    const total = Object.values(shown).reduce((n, hits) => n + hits.length, 0);
    let status = state === "count" ? t.count(total) : t[state];
    if (loading && extra.length) status = t.looking(extra[extra.length - 1]);
    if (state === "count" && total < batch.size) {
      status = lang === "zh" ? "显示 " + total + " 条 · 候选 " + batch.size + " 条"
        : total + " shown · " + batch.size + " fetched";
    }
    if (terms.length) status = t.filtered(total, batch.size);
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
    if (!total) {
      if (terms.length) posts.append(node("p", t.noLocal, "public-hint"));
      return;
    }
    if (!spec.terms.length && !shown.related.length && !shown.other.length) {
      posts.append(...shown.full.map(renderPost));
      return;
    }
    for (const type of ["full", "partial", "other", "related"]) {
      const hits = shown[type];
      if (!hits.length && (type !== "full" || loading || terms.length || !spec.terms.length)) continue;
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
    const candidates = batch;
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
        for (const post of data.posts.slice(0, 12).filter(validPost)) {
          if (!candidates.has(post.code)) candidates.set(post.code, post);
        }
        groups = PublicPhrase.group(candidates.values(), spec, recent);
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

  // Separate from the online form, including for Enter and IME completion.
  refine.addEventListener("input", event => { if (!event.isComposing) draw(); });
  refine.addEventListener("compositionend", draw);
  refine.addEventListener("keydown", event => {
    if (!event.isComposing && event.key === "Enter") refine.blur();
  });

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
