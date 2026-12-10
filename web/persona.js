/* Pure-JS Offline Threads Persona / Receipt Report Engine (zero network, zero external deps, strict CSP). */
(function (root) {
  "use strict";

  const Parser =
    typeof module !== "undefined" && module.exports
      ? require("./parser.js")
      : root.ThreadsExportParser;

  const MAX_PROMPT_CHARS = 2000;
  const AT_MAGNIFIER_PATH =
    "M 14.1 10.7 A 3 3 0 1 1 8.1 10.7 A 3 3 0 1 1 14.1 10.7 L 14.1 12.1 C 14.1 14.2 18.5 14.2 18.5 10.7 A 7.4 7.4 0 1 0 15.86 16.37 L 20.1 20.6";

  const STOPWORDS = new Set([
    // Chinese colloquial & function words
    "真的", "觉得", "今天", "昨天", "明天", "分享", "大家", "推荐", "哈哈", "哈哈哈", "哈哈哈哈",
    "笑死", "一个", "这个", "那个", "这些", "那些", "可以", "就是", "因为", "所以", "但是", "如果",
    "然后", "还是", "已经", "非常", "比较", "一下", "自己", "时候", "东西", "其实", "应该", "需要",
    "开始", "现在", "很多", "这样", "这么", "怎么", "什么", "没有", "不是", "不会", "一样", "发现",
    "感觉", "看到", "知道", "关于", "或者", "不过", "而且", "虽然", "可能", "还有", "只是", "甚至",
    "最近", "以后", "之前", "这里", "那里", "为什么", "我们", "你们", "他们", "她们", "它们", "一些",
    "一直", "有点", "完全", "特别", "超级", "太好", "好好", "一下", "一点", "起来", "出来", "进去",
    "回来", "过去", "觉得", "希望", "喜欢", "想要", "准备", "直接", "基本", "终于", "果然", "原来",
    "应该", "居然", "竟然", "简直", "确实", "当然", "必须", "一定", "绝对", "大概", "差不多", "几乎",
    "以为", "好像", "似乎", "好像", "来说", "的话", "一下", "一天", "一年", "一次", "第一", "第二",
    "时候", "时间", "地方", "问题", "事情", "方法", "方式", "内容", "效果", "结果", "过程", "状态",
    "大家", "朋友", "别人", "个人", "每天", "每次", "每个", "所有", "全部", "任何", "其他", "另外",
    "同时", "比如", "例如", "以及", "通过", "使用", "进行", "成为", "作为", "对于", "由于", "为了",
    // English stopwords & platform boilerplate
    "the", "and", "for", "that", "this", "with", "from", "your", "have", "just", "like", "about",
    "what", "when", "they", "them", "been", "will", "would", "there", "their", "more", "some", "very",
    "also", "into", "only", "than", "then", "here", "really", "think", "know", "good", "best", "make",
    "time", "people", "years", "year", "today", "every", "never", "always", "still", "much", "many",
    "most", "other", "could", "should", "where", "which", "while", "being", "going", "after", "before",
    "first", "second", "thing", "things", "something", "nothing", "anything", "someone", "everyone",
    "because", "through", "between", "around", "under", "over", "again", "right", "great", "little",
    "threads", "thread", "post", "posts", "http", "https", "www", "com", "net", "org", "html", "utm",
  ]);

  const URL_STRIP_RE = /https?:\/\/[^\s<>"')]+|www\.[^\s<>"')]+/gi;
  const EMAIL_STRIP_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const HANDLE_STRIP_RE = /@[A-Za-z0-9._-]+/g;
  const LONG_DIGITS_RE = /\d{5,}/g;
  const EXT_URL_RE = /https?:\/\/([^\s/<>"')]+)/gi;
  const ASCII_FALLBACK_RE = /[a-z][a-z0-9.+#-]{1,21}/gi;
  const CJK_RUN_RE = /[\u4e00-\u9fff]{2,}/g;
  const CJK_PARTICLE_SPLIT_RE =
    /[的了在是有和与及也都很就还把被让给从对向为到以而但或又再更最太不没别请着过吗呢吧啊呀哦嗯啦嘛这那谁哪啥么之于旁]+/g;
  const CJK_EDGE_JUNK_RE =
    /^[个种件条次们中里上下前后内外感性度化式型者]|[个种件条次们中里上下前后内外感性度化式型者]$/;
  const PURE_CJK_WORD_RE = /^[\u4e00-\u9fff]{2,6}$/;
  const PURE_DIGITS_RE = /^\d+$/;
  const ASCII_WORD_RE = /^[a-z0-9.+#-]+$/i;

  const SUPPLEMENTAL_CJK_LEXICON = [
    "人工智能", "大模型", "提示词", "工作流", "智能体", "命令行", "独立开发", "开源", "前端", "后端",
    "架构", "本地", "离线", "实践", "实战", "算法", "数据库", "产品", "复盘", "笔记",
    "设计系统", "交互设计", "微动效", "极简", "排版", "字体", "配色", "美学", "审美", "灵感",
    "胶片", "摄影", "构图", "滤镜", "咖啡", "咖啡厅", "手冲", "拉面", "探店", "甜品",
    "京都", "东京", "大阪", "台北", "香港", "上海", "北京", "深圳", "广州", "旅行",
    "书单", "影评", "播客", "阅读", "写作", "效率", "极客", "穿搭", "手账", "露营",
    "健身", "跑步", "理财", "美股", "投资", "留学", "面试", "简历", "攻略", "教程",
    "测评", "美食", "电影", "音乐", "动漫", "二次元", "游戏", "记录",
  ];

  let cachedCjkLexicon = null;

  function getCjkLexiconByFirstChar() {
    if (cachedCjkLexicon) return cachedCjkLexicon;
    const seen = new Set();
    const byFirst = new Map();
    const addWord = (raw) => {
      const norm = Parser.toSimplifiedNorm(String(raw || "")).trim();
      if (!PURE_CJK_WORD_RE.test(norm) || STOPWORDS.has(norm) || seen.has(norm)) return;
      seen.add(norm);
      const ch = norm[0];
      let bucket = byFirst.get(ch);
      if (!bucket) {
        bucket = [];
        byFirst.set(ch, bucket);
      }
      bucket.push(norm);
    };

    const cats = Array.isArray(Parser.BUILTIN_CATEGORIES) ? Parser.BUILTIN_CATEGORIES : [];
    for (let i = 0; i < cats.length; i++) {
      const lists = [cats[i].strong, cats[i].weak];
      for (let li = 0; li < lists.length; li++) {
        const arr = Array.isArray(lists[li]) ? lists[li] : [];
        for (let k = 0; k < arr.length; k++) addWord(arr[k]);
      }
    }
    for (let i = 0; i < SUPPLEMENTAL_CJK_LEXICON.length; i++) {
      addWord(SUPPLEMENTAL_CJK_LEXICON[i]);
    }
    for (const bucket of byFirst.values()) {
      bucket.sort((a, b) => b.length - a.length);
    }
    cachedCjkLexicon = byFirst;
    return byFirst;
  }

  function probeCjkSegmenter() {
    if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return null;
    try {
      const probe = new Intl.Segmenter("zh", { granularity: "word" });
      // Android Chrome/WebView stripped ICU lacks cjdict: Intl.Segmenter("zh") does not throw
      // but splits every CJK char into length-1 segments. Probe before trusting it.
      const hasCjkDict = Array.from(probe.segment("人工智能工作流")).some(
        (p) => p.isWordLike && p.segment.length >= 2
      );
      return hasCjkDict ? probe : null;
    } catch (_) {
      return null;
    }
  }

  function emitResidualCjkPhrases(span, emitToken) {
    if (!span || span.length < 2) return;
    const parts = span.split(CJK_PARTICLE_SPLIT_RE);
    for (let pi = 0; pi < parts.length; pi++) {
      const seg = parts[pi];
      if (!seg || seg.length < 2) continue;
      if (seg.length <= 3) {
        if (!CJK_EDGE_JUNK_RE.test(seg)) emitToken(seg);
        continue;
      }
      // Longer novel CJK segment: emit clean 2-char and 3-char sliding candidates (capped)
      const lim = Math.min(seg.length, 16);
      for (let i = 0; i + 2 <= lim; i++) {
        const g2 = seg.slice(i, i + 2);
        if (!CJK_EDGE_JUNK_RE.test(g2)) emitToken(g2);
        if (i + 3 <= lim) {
          const g3 = seg.slice(i, i + 3);
          if (!CJK_EDGE_JUNK_RE.test(g3)) emitToken(g3);
        }
      }
    }
  }

  function extractFallbackKeywordsFromPost(cleaned, lexiconByFirst, emitToken) {
    const slice = cleaned.length > 1200 ? cleaned.slice(0, 1200) : cleaned;
    ASCII_FALLBACK_RE.lastIndex = 0;
    let am;
    while ((am = ASCII_FALLBACK_RE.exec(slice)) !== null) {
      emitToken(am[0]);
    }

    const normSlice = Parser.toSimplifiedNorm(slice);
    CJK_RUN_RE.lastIndex = 0;
    let cm;
    while ((cm = CJK_RUN_RE.exec(normSlice)) !== null) {
      const run = cm[0];
      let i = 0;
      let resStart = 0;
      while (i < run.length) {
        const bucket = lexiconByFirst.get(run[i]);
        let matched = "";
        if (bucket) {
          for (let b = 0; b < bucket.length; b++) {
            const cand = bucket[b];
            if (i + cand.length <= run.length && run.startsWith(cand, i)) {
              matched = cand;
              break;
            }
          }
        }
        if (matched) {
          if (i > resStart) emitResidualCjkPhrases(run.slice(resStart, i), emitToken);
          emitToken(matched);
          i += matched.length;
          resStart = i;
        } else {
          i++;
        }
      }
      if (resStart < run.length) {
        emitResidualCjkPhrases(run.slice(resStart), emitToken);
      }
    }
  }

  function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
  }

  function isSelfPost(p) {
    return Boolean(p && p.username === "self" && Array.isArray(p.scopes) && p.scopes.includes("threads"));
  }

  function hasExternalUrl(text) {
    if (!text || (text.indexOf("http") === -1 && text.indexOf("HTTP") === -1)) return false;
    EXT_URL_RE.lastIndex = 0;
    let m;
    while ((m = EXT_URL_RE.exec(text)) !== null) {
      const host = m[1].toLowerCase().replace(/^www\./, "");
      if (host && host !== "threads.com" && host !== "threads.net") return true;
    }
    return false;
  }

  function maskHandle(username) {
    const clean = String(username || "").trim().replace(/^@+/, "");
    if (!clean) return "@***";
    return `@${clean.slice(0, 1)}***`;
  }

  function formatHandleByMode(username, mode) {
    const clean = String(username || "").trim().replace(/^@+/, "");
    if (!clean) return "";
    if (mode === "hidden") return "";
    if (mode === "full") return `@${clean}`;
    return maskHandle(clean);
  }

  function sanitizeSnippet(rawText, maxLen) {
    const cap = typeof maxLen === "number" && maxLen > 10 ? maxLen : 70;
    let s = String(rawText || "");
    s = s.replace(URL_STRIP_RE, " ");
    s = s.replace(EMAIL_STRIP_RE, " ");
    s = s.replace(HANDLE_STRIP_RE, " ");
    s = s.replace(LONG_DIGITS_RE, "[num]");
    s = s.replace(/\s+/g, " ").trim();
    if (s.length > cap) {
      s = s.slice(0, cap - 1).trimEnd() + "…";
    }
    return s;
  }

  function formatLateTimeZh(hour, minute) {
    const hm = `${pad2(hour)}:${pad2(minute)}`;
    if (hour >= 0 && hour <= 4) return `凌晨 ${hm}`;
    if (hour >= 22) return `深夜 ${hm}`;
    return hm;
  }

  function formatLateTimeEn(hour, minute) {
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    const ampm = hour < 12 ? "AM" : "PM";
    return `${pad2(h12)}:${pad2(minute)} ${ampm}`;
  }

  // Per-post word segmentation using Baseline Intl.Segmenter("zh", { granularity: "word" }) with safe fallback
  function extractTopKeywords(textPosts, limit) {
    const maxOut = limit || 10;
    if (!Array.isArray(textPosts) || textPosts.length === 0) return [];

    const segmenter = probeCjkSegmenter();
    const lexiconByFirst = segmenter ? null : getCjkLexiconByFirstChar();

    const docFreq = new Map(); // normKey -> count
    const displayFreq = new Map(); // normKey -> Map<displayForm, count>
    const maxSample = 1800;
    const stride = textPosts.length > maxSample ? textPosts.length / maxSample : 1;
    const sampleCount = textPosts.length > maxSample ? maxSample : textPosts.length;

    for (let s = 0; s < sampleCount; s++) {
      const idx = stride === 1 ? s : Math.floor(s * stride);
      const raw = String(textPosts[idx].text || "");
      if (!raw.trim()) continue;
      // Strip URLs, emails, and @handles BEFORE segmentation so zero noise/handles leak into keywords
      const cleaned = raw
        .replace(URL_STRIP_RE, " ")
        .replace(EMAIL_STRIP_RE, " ")
        .replace(HANDLE_STRIP_RE, " ");
      if (!cleaned.trim()) continue;

      const seenInPost = new Set();
      const emitToken = (token) => {
        const trimmed = token.trim();
        if (!trimmed || PURE_DIGITS_RE.test(trimmed)) return;
        const isAscii = ASCII_WORD_RE.test(trimmed);
        if (isAscii) {
          if (trimmed.length < 2 || trimmed.length > 22) return;
        } else {
          if (trimmed.length < 2 || trimmed.length > 10) return;
        }
        const norm = Parser.toSimplifiedNorm(trimmed).toLowerCase();
        if (STOPWORDS.has(norm)) return;
        if (seenInPost.has(norm)) return;
        seenInPost.add(norm);
        docFreq.set(norm, (docFreq.get(norm) || 0) + 1);
        let forms = displayFreq.get(norm);
        if (!forms) {
          forms = new Map();
          displayFreq.set(norm, forms);
        }
        const disp = isAscii ? trimmed : Parser.toSimplifiedNorm(trimmed);
        forms.set(disp, (forms.get(disp) || 0) + 1);
      };

      if (segmenter) {
        // Segment each short post individually (prevents mobile WebView stack overflow on giant concatenated strings)
        const slice = cleaned.length > 1200 ? cleaned.slice(0, 1200) : cleaned;
        for (const part of segmenter.segment(slice)) {
          if (part.isWordLike) emitToken(part.segment);
        }
      } else {
        extractFallbackKeywordsFromPost(cleaned, lexiconByFirst, emitToken);
      }
    }

    const minDf = textPosts.length >= 10 ? 2 : 1;
    const ranked = [];
    for (const [norm, count] of docFreq.entries()) {
      if (count < minDf) continue;
      let bestLabel = norm;
      let bestCnt = -1;
      const forms = displayFreq.get(norm);
      if (forms) {
        for (const [f, c] of forms.entries()) {
          if (c > bestCnt) {
            bestCnt = c;
            bestLabel = f;
          }
        }
      }
      ranked.push({ key: norm, label: bestLabel, count });
    }

    ranked.sort((a, b) => (b.count !== a.count ? b.count - a.count : a.key.localeCompare(b.key)));

    // In fallback n-gram mode, drop shorter CJK fragments completely subsumed by an equal-or-higher-df longer term
    if (!segmenter && ranked.length > 1) {
      const deduped = [];
      for (let i = 0; i < ranked.length && deduped.length < maxOut; i++) {
        const cur = ranked[i];
        const isCjkShort = !ASCII_WORD_RE.test(cur.key) && cur.key.length <= 2;
        if (
          isCjkShort &&
          deduped.some(
            (kept) =>
              kept.key.length > cur.key.length && kept.count >= cur.count && kept.key.includes(cur.key)
          )
        ) {
          continue;
        }
        deduped.push(cur);
      }
      return deduped;
    }

    return ranked.slice(0, maxOut);
  }

  function categoryMetaById(id) {
    for (let i = 0; i < Parser.BUILTIN_CATEGORIES.length; i++) {
      if (Parser.BUILTIN_CATEGORIES[i].id === id) return Parser.BUILTIN_CATEGORIES[i];
    }
    return Parser.UNCATEGORIZED_META;
  }

  function computePersonaProfile(posts) {
    const all = Array.isArray(posts) ? posts : [];
    const totalPosts = all.length;

    let savedCount = 0;
    let likedCount = 0;
    let threadsCount = 0;
    let bothSavedLiked = 0;
    let urlPostsCount = 0;
    let photoPostsCount = 0;
    let pureTextCount = 0;

    const textPosts = [];
    const timedTextPosts = [];
    const hours = new Array(24).fill(0);
    const dayCounts = new Map(); // YYYY.MM.DD -> { count, epochDay }
    const creatorCounts = new Map(); // lower -> { username, count }

    let timedPostsCount = 0;
    let weekendCount = 0;
    let minTs = 0;
    let maxTs = 0;
    let latestLateMin = -1; // highest minute-of-day in [00:00..04:59]
    let latestLateClock = null;
    let latestEveMin = -1; // fallback highest minute-of-day in [21:00..23:59]
    let latestEveClock = null;

    const catCounts = new Map();
    let uncatTextCount = 0;

    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      const scopes = Array.isArray(p.scopes) ? p.scopes : [];
      const hasSaved = scopes.includes("saved");
      const hasLiked = scopes.includes("liked");
      const hasThreads = scopes.includes("threads");
      if (hasSaved) savedCount++;
      if (hasLiked) likedCount++;
      if (hasThreads) threadsCount++;
      if (hasSaved && hasLiked) bothSavedLiked++;

      // Creators (non-empty, non-self)
      if (p.username && !isSelfPost(p)) {
        const lk = p.username.toLowerCase();
        const prev = creatorCounts.get(lk);
        if (prev) prev.count++;
        else creatorCounts.set(lk, { username: p.username, count: 1 });
      }

      // Text-bearing posts (strict denominator for categories, drift & keywords)
      const hasText = Boolean(p.text && String(p.text).trim().length > 0);
      const hasPhotos = Array.isArray(p.mediaUris) && p.mediaUris.length > 0;
      if (hasText) {
        textPosts.push(p);
        const cats = Array.isArray(p._cats) ? p._cats : Parser.classifyPostCategories(p);
        let matchedBuiltin = false;
        for (let c = 0; c < cats.length; c++) {
          if (cats[c] !== "uncategorized") {
            catCounts.set(cats[c], (catCounts.get(cats[c]) || 0) + 1);
            matchedBuiltin = true;
          }
        }
        if (!matchedBuiltin) uncatTextCount++;

        const hasUrl = hasExternalUrl(p.text);
        if (hasUrl) urlPostsCount++;
        if (hasPhotos) photoPostsCount++;
        if (!hasUrl && !hasPhotos) pureTextCount++;
      } else if (hasPhotos) {
        photoPostsCount++;
      }

      // Local-timezone timing stats
      const ts = Number(p.takenAt || 0);
      if (Number.isFinite(ts) && ts > 0) {
        timedPostsCount++;
        if (!minTs || ts < minTs) minTs = ts;
        if (ts > maxTs) maxTs = ts;
        const d = new Date(ts * 1000);
        const h = d.getHours();
        const m = d.getMinutes();
        hours[h]++;
        const dow = d.getDay();
        if (dow === 0 || dow === 6) weekendCount++;

        const minOfDay = h * 60 + m;
        if (h >= 0 && h <= 4 && minOfDay > latestLateMin) {
          latestLateMin = minOfDay;
          latestLateClock = { hour: h, minute: m, isLateNight: true };
        } else if (h >= 21 && minOfDay > latestEveMin) {
          latestEveMin = minOfDay;
          latestEveClock = { hour: h, minute: m, isLateNight: false };
        }

        const dayKey = `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
        const prevDay = dayCounts.get(dayKey);
        if (prevDay) {
          prevDay.count++;
        } else {
          const localNoonEpochDay = Math.floor(
            new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0).getTime() / 86400000
          );
          dayCounts.set(dayKey, { day: dayKey, count: 1, epochDay: localNoonEpochDay });
        }

        if (hasText) {
          timedTextPosts.push({ post: p, ts });
        }
      }
    }

    const textPostsCount = textPosts.length;

    // 24h peak 2-hour window & late-night share
    let peakStart = 0;
    let peakSum = -1;
    for (let h = 0; h < 24; h++) {
      const s = hours[h] + hours[(h + 1) % 24];
      if (s > peakSum) {
        peakSum = s;
        peakStart = h;
      }
    }
    const peakEnd = (peakStart + 2) % 24;
    const lateSum = hours[0] + hours[1] + hours[2] + hours[3] + hours[4];
    const lateNightPct = timedPostsCount > 0 ? Math.round((lateSum / timedPostsCount) * 100) : 0;
    const weekendPct = timedPostsCount > 0 ? Math.round((weekendCount / timedPostsCount) * 100) : 0;
    const latestAnchorRaw = latestLateClock || latestEveClock;
    const latestAnchor = latestAnchorRaw
      ? {
          hour: latestAnchorRaw.hour,
          minute: latestAnchorRaw.minute,
          isLateNight: latestAnchorRaw.isLateNight,
          zh: formatLateTimeZh(latestAnchorRaw.hour, latestAnchorRaw.minute),
          en: formatLateTimeEn(latestAnchorRaw.hour, latestAnchorRaw.minute),
        }
      : null;

    // Categories sorted by count (strict denominator = textPostsCount)
    const categories = [];
    for (const [id, count] of catCounts.entries()) {
      const meta = categoryMetaById(id);
      const pct = textPostsCount > 0 ? Math.round((count / textPostsCount) * 100) : 0;
      categories.push({ id, zh: meta.zh, en: meta.en, count, pct });
    }
    categories.sort((a, b) => (b.count !== a.count ? b.count - a.count : a.id.localeCompare(b.id)));
    const topCategories = categories.slice(0, 5);

    // Date span, burst day, longest silence gap
    let spanDays = 0;
    let spanMonths = 0;
    let dateFrom = "";
    let dateTo = "";
    if (minTs > 0 && maxTs >= minTs) {
      const a = new Date(minTs * 1000);
      const b = new Date(maxTs * 1000);
      spanDays = Math.max(1, Math.round((maxTs - minTs) / 86400) + 1);
      spanMonths = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
      dateFrom = `${a.getFullYear()}.${pad2(a.getMonth() + 1)}`;
      dateTo = `${b.getFullYear()}.${pad2(b.getMonth() + 1)}`;
    }

    let burstDay = null;
    const activeDays = Array.from(dayCounts.values()).sort((a, b) => a.epochDay - b.epochDay);
    for (let i = 0; i < activeDays.length; i++) {
      if (!burstDay || activeDays[i].count > burstDay.count) {
        burstDay = { day: activeDays[i].day, count: activeDays[i].count };
      }
    }
    if (burstDay && burstDay.count < 2) burstDay = null;

    let longestGapDays = 0;
    for (let i = 1; i < activeDays.length; i++) {
      const gap = activeDays[i].epochDay - activeDays[i - 1].epochDay;
      if (gap > longestGapDays) longestGapDays = gap;
    }
    if (longestGapDays < 7) longestGapDays = 0;

    // Interest Drift (ONLY when spanDays >= 120 AND each chronological half has >= 20 text posts)
    let drift = null;
    if (spanDays >= 120 && timedTextPosts.length >= 40) {
      timedTextPosts.sort((a, b) => a.ts - b.ts);
      const mid = Math.floor(timedTextPosts.length / 2);
      const firstHalf = timedTextPosts.slice(0, mid);
      const secondHalf = timedTextPosts.slice(mid);
      if (firstHalf.length >= 20 && secondHalf.length >= 20) {
        const countHalf = (arr) => {
          const map = new Map();
          for (let i = 0; i < arr.length; i++) {
            const p = arr[i].post;
            const cats = Array.isArray(p._cats) ? p._cats : Parser.classifyPostCategories(p);
            for (let c = 0; c < cats.length; c++) {
              if (cats[c] !== "uncategorized") {
                map.set(cats[c], (map.get(cats[c]) || 0) + 1);
              }
            }
          }
          return map;
        };
        const m1 = countHalf(firstHalf);
        const m2 = countHalf(secondHalf);
        let bestRise = null;
        let bestPrev = null;
        for (let i = 0; i < Parser.BUILTIN_CATEGORIES.length; i++) {
          const b = Parser.BUILTIN_CATEGORIES[i];
          const p1 = Math.round(((m1.get(b.id) || 0) / firstHalf.length) * 100);
          const p2 = Math.round(((m2.get(b.id) || 0) / secondHalf.length) * 100);
          const delta = p2 - p1;
          if (delta >= 5 && (!bestRise || delta > bestRise.deltaPct)) {
            bestRise = { id: b.id, zh: b.zh, en: b.en, deltaPct: delta, firstPct: p1, secondPct: p2 };
          }
          if (p1 > 0 && (!bestPrev || p1 > bestPrev.firstPct)) {
            bestPrev = { id: b.id, zh: b.zh, en: b.en, firstPct: p1 };
          }
        }
        if (bestRise && bestPrev && bestPrev.id !== bestRise.id) {
          drift = {
            fromId: bestPrev.id,
            fromZh: bestPrev.zh,
            fromEn: bestPrev.en,
            toId: bestRise.id,
            toZh: bestRise.zh,
            toEn: bestRise.en,
            deltaPct: bestRise.deltaPct,
          };
        } else if (bestRise) {
          drift = {
            fromId: "",
            fromZh: "",
            fromEn: "",
            toId: bestRise.id,
            toZh: bestRise.zh,
            toEn: bestRise.en,
            deltaPct: bestRise.deltaPct,
          };
        }
      }
    }

    // Dimension 1: Behavior Archetype + Cross-Category Contrast (handles Moderate User Problem!)
    const isNightOwl = lateNightPct >= 22 && timedPostsCount >= 5;
    let coreZh = "Threads 漫游者";
    let coreEn = "Threads Wanderer";
    if (totalPosts > 0 && threadsCount >= 3 && threadsCount / totalPosts >= 0.15) {
      coreZh = "脆海造浪写手";
      coreEn = "Thread Wave-Maker";
    } else if (savedCount >= 5 && bothSavedLiked / savedCount >= 0.35) {
      coreZh = "双料认证严选派";
      coreEn = "Double-Stamped Curator";
    } else if (savedCount >= 5 && savedCount / Math.max(1, threadsCount) >= 10) {
      coreZh = "松鼠型收藏家";
      coreEn = "Squirrel Archivist";
    } else if (likedCount > savedCount * 1.6 && threadsCount <= 2) {
      coreZh = "脆圈观察员";
      coreEn = "Threads Observer";
    } else if (savedCount >= likedCount && savedCount > 0) {
      coreZh = "灵感拾荒收藏家";
      coreEn = "Thought Collector";
    }
    const archetypeZh = isNightOwl ? `深夜${coreZh}` : coreZh;
    const archetypeEn = isNightOwl ? `Late-Night ${coreEn}` : coreEn;

    let contrastZh = "随性收藏派 · 按心情留住当下瞬间";
    let contrastEn = "Instinctive saver — keeping moments by mood";
    if (topCategories.length >= 2 && topCategories[0].pct >= 8 && topCategories[1].pct >= 6) {
      contrastZh = `一边存「${topCategories[0].zh}」${topCategories[0].pct}%，一边攒「${topCategories[1].zh}」${topCategories[1].pct}%`;
      contrastEn = `Split between ${topCategories[0].en} (${topCategories[0].pct}%) & ${topCategories[1].en} (${topCategories[1].pct}%)`;
    } else if (topCategories.length >= 1 && topCategories[0].pct >= 8) {
      contrastZh = `信息食谱核心偏向「${topCategories[0].zh}」（${topCategories[0].pct}%）`;
      contrastEn = `Core media diet leans ${topCategories[0].en} (${topCategories[0].pct}%)`;
    }

    // Format preference
    const urlPct = textPostsCount > 0 ? Math.round((urlPostsCount / textPostsCount) * 100) : 0;
    const photoPct = totalPosts > 0 ? Math.round((photoPostsCount / totalPosts) * 100) : 0;
    const pureTextPct = textPostsCount > 0 ? Math.round((pureTextCount / textPostsCount) * 100) : 0;
    let formatZh = "文字金句派";
    let formatEn = "Pure-Text Reader";
    if (urlPct >= 28) {
      formatZh = "外链情报搬运党";
      formatEn = "Link Curator";
    } else if (photoPct >= 25) {
      formatZh = "图文视觉记录派";
      formatEn = "Visual Collector";
    } else if (urlPct >= 12 && pureTextPct >= 50) {
      formatZh = "文字 + 外链均衡派";
      formatEn = "Balanced Text & Links";
    }

    const topCreators = Array.from(creatorCounts.values())
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.username.localeCompare(b.username)))
      .slice(0, 5);

    const keywords = extractTopKeywords(textPosts, 10);

    return {
      totalPosts,
      savedCount,
      likedCount,
      threadsCount,
      bothSavedLiked,
      textPostsCount,
      timedPostsCount,
      uncatTextCount,
      archetype: { zh: archetypeZh, en: archetypeEn, isNightOwl },
      contrast: { zh: contrastZh, en: contrastEn },
      clock: {
        hours,
        peakWindow: {
          startHour: peakStart,
          endHour: peakEnd,
          count: Math.max(0, peakSum),
          label: `${pad2(peakStart)}:00–${pad2(peakEnd)}:00`,
        },
        lateNightPct,
        weekendPct,
        latestAnchor,
      },
      topCategories,
      allCategories: categories,
      drift,
      keywords,
      topCreators,
      creatorsKnownCount: creatorCounts.size,
      milestones: {
        dateFrom,
        dateTo,
        spanDays,
        spanMonths,
        activeDaysCount: activeDays.length,
        burstDay,
        longestGapDays,
        formatPref: {
          zh: formatZh,
          en: formatEn,
          urlPct,
          photoPct,
          pureTextPct,
        },
      },
    };
  }

  function pickStratifiedSnippets(posts, topCategories, maxCount) {
    const cap = maxCount || 8;
    const candidates = (Array.isArray(posts) ? posts : []).filter(
      (p) => p && p.text && String(p.text).trim().length >= 8
    );
    if (candidates.length === 0) return [];

    const picked = [];
    const pickedCodes = new Set();
    const tryAdd = (p) => {
      if (!p || pickedCodes.has(p.code) || picked.length >= cap) return false;
      const clean = sanitizeSnippet(p.text, 70);
      if (clean.length < 6) return false;
      pickedCodes.add(p.code);
      picked.push(clean);
      return true;
    };

    // 1. Up to 2 per top-3 categories
    const topIds = (topCategories || []).slice(0, 3).map((c) => c.id);
    for (let ti = 0; ti < topIds.length && picked.length < cap; ti++) {
      let added = 0;
      for (let i = 0; i < candidates.length && added < 2 && picked.length < cap; i++) {
        const cats = Array.isArray(candidates[i]._cats)
          ? candidates[i]._cats
          : Parser.classifyPostCategories(candidates[i]);
        if (cats.includes(topIds[ti]) && tryAdd(candidates[i])) added++;
      }
    }

    // 2. Late-night post sample (00:00..04:59)
    for (let i = 0; i < candidates.length && picked.length < cap; i++) {
      const ts = Number(candidates[i].takenAt || 0);
      if (ts > 0) {
        const h = new Date(ts * 1000).getHours();
        if (h >= 0 && h <= 4 && tryAdd(candidates[i])) break;
      }
    }

    // 3. Authored thread sample
    for (let i = 0; i < candidates.length && picked.length < cap; i++) {
      if (isSelfPost(candidates[i]) && tryAdd(candidates[i])) break;
    }

    // 4. Fill remaining slots evenly spaced across timeline
    if (picked.length < cap) {
      const step = Math.max(1, Math.floor(candidates.length / (cap + 1)));
      for (let i = 0; i < candidates.length && picked.length < cap; i += step) {
        tryAdd(candidates[i]);
      }
    }
    return picked;
  }

  function buildAiRoastPrompt(profile, options) {
    const opts = options || {};
    const lang = opts.lang === "en" ? "en" : "zh";
    const excluded = opts.excludedKeywords instanceof Set ? opts.excludedKeywords : new Set();
    const includeSnippets = Boolean(opts.includeSnippets);
    const posts = Array.isArray(opts.posts) ? opts.posts : [];

    const activeKws = (profile.keywords || [])
      .filter((k) => !excluded.has(k.key))
      .slice(0, 10)
      .map((k) => k.label);

    const catStr = (profile.topCategories || [])
      .map((c) => `${lang === "zh" ? c.zh : c.en} ${c.pct}%`)
      .join(" / ");

    const lines = [];
    if (lang === "zh") {
      lines.push("你是一位观察敏锐、幽默但不爹味、绝不做人身攻击的社交行为分析评论员。");
      lines.push("下面是我从 Threads 官方导出中在本地离线统计出的脱敏行为摘要（零隐私泄露、不含任何账号名）。");
      lines.push("请基于「全局行为矛盾、作息节律与跨类反差」（而非抓单个词贴刻板标签），用轻松适合发 Threads 分享的中文写 4 段短评：");
      lines.push("1. 一句毒舌又好笑的灵魂定性标题；");
      lines.push("2. 拆解我最反差的两组数据矛盾；");
      lines.push("3. 荒诞但合理的预测：半年后的我在 Threads 上会变成什么样；");
      lines.push("4. 一句有温度的「信息食谱微调建议」。");
      lines.push("");
      lines.push("【本地离线统计画像】");
      if (profile.milestones.dateFrom) {
        lines.push(`- 时间跨度：${profile.milestones.dateFrom} — ${profile.milestones.dateTo}（约 ${profile.milestones.spanDays} 天）`);
      }
      lines.push(
        `- 行为结构：共 ${profile.totalPosts} 条记忆（收藏 ${profile.savedCount} / 点赞 ${profile.likedCount} / 原创 ${profile.threadsCount} / 既赞又藏 ${profile.bothSavedLiked}）`
      );
      lines.push(`- 初始行为人格：${profile.archetype.zh}（${profile.contrast.zh}）`);
      if (profile.timedPostsCount > 0) {
        const anchor = profile.clock.latestAnchor ? `，最晚记录 ${profile.clock.latestAnchor.zh}` : "";
        lines.push(
          `- 24h 节律（基于 ${profile.timedPostsCount} 条含时间记录）：峰值 ${profile.clock.peakWindow.label}，凌晨 00–05 点占 ${profile.clock.lateNightPct}%，周末占 ${profile.clock.weekendPct}%${anchor}`
        );
      }
      if (catStr) {
        lines.push(`- 主题成分（基于 ${profile.textPostsCount} 条含正文记忆）：${catStr}`);
      }
      if (profile.drift) {
        const driftText = profile.drift.fromZh
          ? `${profile.drift.fromZh} → ${profile.drift.toZh} (+${profile.drift.deltaPct}%)`
          : `${profile.drift.toZh} (+${profile.drift.deltaPct}%)`;
        lines.push(`- 兴趣漂移：${driftText}`);
      }
      if (activeKws.length > 0) {
        lines.push(`- 个人高频词印：${activeKws.join("、")}`);
      }
      const msBits = [];
      if (profile.milestones.burstDay) {
        msBits.push(`单日爆发 ${profile.milestones.burstDay.day}（${profile.milestones.burstDay.count} 条）`);
      }
      if (profile.milestones.longestGapDays > 0) {
        msBits.push(`最长沉默 ${profile.milestones.longestGapDays} 天后回归`);
      }
      msBits.push(`内容偏好：${profile.milestones.formatPref.zh}（外链 ${profile.milestones.formatPref.urlPct}% / 附图 ${profile.milestones.formatPref.photoPct}%）`);
      lines.push(`- 里程碑与形态：${msBits.join("；")}`);
    } else {
      lines.push("You are a sharp, witty social-media behavior analyst (playful roast, zero lecturing, zero mean personal attacks).");
      lines.push("Below is my locally computed, anonymized Threads behavior summary (zero handles, zero private DMs).");
      lines.push("Analyze global contradictions, timing rhythms, and cross-topic contrasts (avoid shallow single-word stereotypes) and write 4 punchy, shareable sections:");
      lines.push("1. One-line witty archetype roast;");
      lines.push("2. Two funniest behavioral contradictions in my data;");
      lines.push("3. Playful prediction of who I'll become on Threads in 6 months;");
      lines.push("4. One warm, practical tweak for my media diet.");
      lines.push("");
      lines.push("[Offline Behavioral Profile]");
      if (profile.milestones.dateFrom) {
        lines.push(`- Span: ${profile.milestones.dateFrom} - ${profile.milestones.dateTo} (~${profile.milestones.spanDays} days)`);
      }
      lines.push(
        `- Mix: ${profile.totalPosts} memories (Saved ${profile.savedCount} / Liked ${profile.likedCount} / Authored ${profile.threadsCount} / Both ${profile.bothSavedLiked})`
      );
      lines.push(`- Archetype: ${profile.archetype.en} (${profile.contrast.en})`);
      if (profile.timedPostsCount > 0) {
        const anchor = profile.clock.latestAnchor ? `, latest activity ${profile.clock.latestAnchor.en}` : "";
        lines.push(
          `- 24h Rhythm (n=${profile.timedPostsCount} timed): peak ${profile.clock.peakWindow.label}, late-night 00-05h ${profile.clock.lateNightPct}%, weekend ${profile.clock.weekendPct}%${anchor}`
        );
      }
      if (catStr) {
        lines.push(`- Topics (denominator=${profile.textPostsCount} posts with text): ${catStr}`);
      }
      if (profile.drift) {
        const driftText = profile.drift.fromEn
          ? `${profile.drift.fromEn} -> ${profile.drift.toEn} (+${profile.drift.deltaPct}%)`
          : `${profile.drift.toEn} (+${profile.drift.deltaPct}%)`;
        lines.push(`- Interest drift: ${driftText}`);
      }
      if (activeKws.length > 0) {
        lines.push(`- Top keywords: ${activeKws.join(", ")}`);
      }
      const msBits = [];
      if (profile.milestones.burstDay) {
        msBits.push(`Peak day ${profile.milestones.burstDay.day} (${profile.milestones.burstDay.count} items)`);
      }
      if (profile.milestones.longestGapDays > 0) {
        msBits.push(`Longest break ${profile.milestones.longestGapDays}d`);
      }
      msBits.push(`Format: ${profile.milestones.formatPref.en} (links ${profile.milestones.formatPref.urlPct}% / photos ${profile.milestones.formatPref.photoPct}%)`);
      lines.push(`- Milestones: ${msBits.join("; ")}`);
    }

    if (includeSnippets) {
      const snippets = pickStratifiedSnippets(posts, profile.topCategories, 8);
      if (snippets.length > 0) {
        lines.push("");
        lines.push(lang === "zh" ? "【匿名抽样短句（已剥离账号与链接）】" : "[Anonymized Sample Snippets (handles & URLs stripped)]");
        for (let i = 0; i < snippets.length; i++) {
          const candidateLine = `${i + 1}. ${snippets[i]}`;
          const nextLen = lines.join("\n").length + 1 + candidateLine.length;
          if (nextLen > MAX_PROMPT_CHARS) break;
          lines.push(candidateLine);
        }
      }
    }

    let out = lines.join("\n");
    if (out.length > MAX_PROMPT_CHARS) {
      out = out.slice(0, MAX_PROMPT_CHARS - 1).trimEnd() + "…";
    }
    return out;
  }

  // ---------- Pure Native Canvas 2D 4:5 (1080x1350) Monochrome Threads Receipt Renderer ----------

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawDashedRule(ctx, x1, x2, y, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.restore();
  }

  function fitFontText(ctx, text, maxWidth, startPx, minPx, weight, family) {
    let size = startPx;
    while (size > minPx) {
      ctx.font = `${weight} ${size}px ${family}`;
      if (ctx.measureText(text).width <= maxWidth) break;
      size -= 2;
    }
    return size;
  }

  function ellipsizeCanvasText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(s + "…").width > maxWidth) {
      s = s.slice(0, -1);
    }
    return s + "…";
  }

  function renderReceiptCanvas(canvas, profile, options) {
    const opts = options || {};
    const theme = opts.theme === "dark" ? "dark" : "light";
    const lang = opts.lang === "en" ? "en" : "zh";
    const creatorMode = opts.creatorMode || "masked"; // "masked" | "hidden" | "full"
    const excluded = opts.excludedKeywords instanceof Set ? opts.excludedKeywords : new Set();

    const W = 1080;
    const H = 1350;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Segoe UI", Roboto, sans-serif';
    const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

    const pal =
      theme === "dark"
        ? {
            bg: "#0A0A0A",
            surface: "#141414",
            pillBg: "#1A1A1A",
            pillBorder: "#2E2E2E",
            ink: "#F3F5F7",
            ink2: "#C7C7CC",
            muted: "#8E8E93",
            barMuted: "#2C2C2E",
            barTrack: "#1C1C1E",
            rule: "#28282A",
            heart: "#FF4554",
          }
        : {
            bg: "#FFFFFF",
            surface: "#F6F6F6",
            pillBg: "#F3F3F3",
            pillBorder: "#DCDCDC",
            ink: "#0E0E0E",
            ink2: "#3A3A3C",
            muted: "#737373",
            barMuted: "#D4D4D4",
            barTrack: "#EFEFEF",
            rule: "#DCDCDC",
            heart: "#FF3040",
          };

    // Background & crisp outer paper frame
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 28);
    ctx.stroke();

    const L = 74;
    const R = W - 74;
    const CW = R - L;

    // 1. Receipt Header (y = 66..136)
    ctx.save();
    ctx.translate(L, 66);
    ctx.scale(2.15, 2.15);
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 1.9;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (typeof Path2D === "function") {
      ctx.stroke(new Path2D(AT_MAGNIFIER_PATH));
    }
    ctx.restore();

    ctx.fillStyle = pal.ink;
    ctx.font = `700 28px ${SANS}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(lang === "zh" ? "THREADS 成分小票" : "THREADS RECEIPT", L + 66, 98);

    ctx.fillStyle = pal.muted;
    ctx.font = `500 20px ${MONO}`;
    const spanText = profile.milestones.dateFrom
      ? `${profile.milestones.dateFrom} — ${profile.milestones.dateTo}`
      : lang === "zh"
        ? "本地离线档案"
        : "OFFLINE ARCHIVE";
    ctx.fillText(spanText, L + 66, 126);

    ctx.textAlign = "right";
    ctx.fillStyle = pal.muted;
    ctx.font = `600 20px ${MONO}`;
    ctx.fillText(`NO. ${String(profile.totalPosts).padStart(5, "0")}`, R, 98);
    ctx.font = `500 18px ${MONO}`;
    ctx.fillText("LOCAL · ZERO UPLOAD", R, 126);

    drawDashedRule(ctx, L, R, 154, pal.rule);

    // 2. Archetype Hero Block (y = 182..344)
    ctx.textAlign = "left";
    ctx.fillStyle = pal.muted;
    ctx.font = `600 18px ${MONO}`;
    ctx.fillText(lang === "zh" ? "BEHAVIOR ARCHETYPE · 行为人格" : "BEHAVIOR ARCHETYPE", L, 194);

    const archTitle = lang === "zh" ? profile.archetype.zh : profile.archetype.en;
    const archSize = fitFontText(ctx, archTitle, CW, 54, 34, "800", SANS);
    ctx.fillStyle = pal.ink;
    ctx.font = `800 ${archSize}px ${SANS}`;
    ctx.fillText(ellipsizeCanvasText(ctx, archTitle, CW), L, 258);

    const contrastLine = lang === "zh" ? profile.contrast.zh : profile.contrast.en;
    const subSize = fitFontText(ctx, contrastLine, CW, 25, 19, "500", SANS);
    ctx.fillStyle = pal.ink2;
    ctx.font = `500 ${subSize}px ${SANS}`;
    ctx.fillText(ellipsizeCanvasText(ctx, contrastLine, CW), L, 300);

    // Compact behavior counters row with sole #FF3040 heart accent
    let mx = L;
    const my = 342;
    ctx.font = `600 21px ${MONO}`;
    const seg1 = lang === "zh" ? `${profile.savedCount} 收藏   ·   ` : `${profile.savedCount} SAVED   ·   `;
    ctx.fillStyle = pal.muted;
    ctx.fillText(seg1, mx, my);
    mx += ctx.measureText(seg1).width;

    ctx.fillStyle = pal.heart;
    ctx.fillText("♥ ", mx, my);
    mx += ctx.measureText("♥ ").width;

    const seg2 =
      lang === "zh"
        ? `${profile.likedCount} 点赞   ·   ${profile.threadsCount} 原创`
        : `${profile.likedCount} LIKED   ·   ${profile.threadsCount} AUTHORED`;
    ctx.fillStyle = pal.muted;
    ctx.fillText(seg2, mx, my);

    drawDashedRule(ctx, L, R, 372, pal.rule);

    // 3. 24h Bio-Clock Histogram (y = 404..614)
    ctx.textAlign = "left";
    ctx.fillStyle = pal.muted;
    ctx.font = `600 18px ${MONO}`;
    ctx.fillText(lang === "zh" ? "24H BIO-CLOCK · 刷脆生物钟" : "24H BIO-CLOCK · LOCAL TIME", L, 412);

    ctx.textAlign = "right";
    ctx.fillStyle = pal.ink;
    ctx.font = `700 21px ${MONO}`;
    const peakTxt =
      profile.timedPostsCount > 0
        ? `${lang === "zh" ? "峰值 " : "PEAK "}${profile.clock.peakWindow.label}`
        : lang === "zh"
          ? "暂无时间戳"
          : "NO TIMESTAMPS";
    ctx.fillText(peakTxt, R, 412);

    // Draw 24 bars
    const chartTop = 436;
    const chartH = 104;
    const gap = 8;
    const barW = (CW - gap * 23) / 24;
    const maxH = Math.max(1, ...profile.clock.hours);
    const pStart = profile.clock.peakWindow.startHour;
    const pNext = (pStart + 1) % 24;

    for (let h = 0; h < 24; h++) {
      const cnt = profile.clock.hours[h];
      const bh = cnt > 0 ? Math.max(8, Math.round((cnt / maxH) * chartH)) : 4;
      const bx = L + h * (barW + gap);
      const by = chartTop + (chartH - bh);
      const isPeak = profile.timedPostsCount > 0 && (h === pStart || h === pNext);
      ctx.fillStyle = isPeak ? pal.ink : cnt > 0 ? pal.barMuted : pal.barTrack;
      drawRoundedRect(ctx, bx, by, barW, bh, 5);
      ctx.fill();
    }

    // Hour axis ticks
    ctx.fillStyle = pal.muted;
    ctx.font = `500 17px ${MONO}`;
    const axisMarks = [0, 6, 12, 18, 23];
    for (let i = 0; i < axisMarks.length; i++) {
      const hr = axisMarks[i];
      const bx = L + hr * (barW + gap) + barW / 2;
      ctx.textAlign = hr === 0 ? "left" : hr === 23 ? "right" : "center";
      ctx.fillText(pad2(hr), hr === 0 ? L : hr === 23 ? R : bx, chartTop + chartH + 26);
    }

    ctx.textAlign = "left";
    ctx.fillStyle = pal.ink2;
    ctx.font = `500 21px ${SANS}`;
    const anchorStr = profile.clock.latestAnchor
      ? lang === "zh"
        ? ` · 最晚记录 ${profile.clock.latestAnchor.zh}`
        : ` · Latest ${profile.clock.latestAnchor.en}`
      : "";
    const clockLine =
      profile.timedPostsCount > 0
        ? lang === "zh"
          ? `凌晨 00–05 点占 ${profile.clock.lateNightPct}% · 周末占 ${profile.clock.weekendPct}%${anchorStr}`
          : `Late-night (00–05h) ${profile.clock.lateNightPct}% · Weekend ${profile.clock.weekendPct}%${anchorStr}`
        : lang === "zh"
          ? "当前样本不含具体时间记录"
          : "No timestamp records in archive";
    ctx.fillText(ellipsizeCanvasText(ctx, clockLine, CW), L, 606);

    drawDashedRule(ctx, L, R, 634, pal.rule);

    // 4. Topic Composition Bars + Honest Denominator + Interest Drift (y = 666..930)
    ctx.textAlign = "left";
    ctx.fillStyle = pal.muted;
    ctx.font = `600 18px ${MONO}`;
    ctx.fillText(lang === "zh" ? "MEDIA DIET · 主题成分" : "MEDIA DIET · TOP TOPICS", L, 672);

    ctx.textAlign = "right";
    ctx.fillStyle = pal.muted;
    ctx.font = `500 18px ${SANS}`;
    const denomText =
      lang === "zh"
        ? `基于 ${profile.textPostsCount} 条含正文记忆`
        : `Denominator: ${profile.textPostsCount} text posts`;
    ctx.fillText(denomText, R, 672);

    const topCats = (profile.topCategories || []).slice(0, profile.drift ? 4 : 5);
    let cy = 716;
    if (topCats.length === 0) {
      ctx.textAlign = "left";
      ctx.fillStyle = pal.muted;
      ctx.font = `500 22px ${SANS}`;
      ctx.fillText(lang === "zh" ? "含正文记忆较少，暂未形成明显主题聚类" : "Too few text posts for topic clusters yet", L, cy + 16);
    } else {
      const labelW = 190;
      const pctW = 74;
      const trackX = L + labelW;
      const trackW = CW - labelW - pctW;
      const maxPct = Math.max(1, topCats[0].pct);
      for (let i = 0; i < topCats.length; i++) {
        const c = topCats[i];
        ctx.textAlign = "left";
        ctx.fillStyle = i === 0 ? pal.ink : pal.ink2;
        ctx.font = `${i === 0 ? "700" : "500"} 23px ${SANS}`;
        ctx.fillText(ellipsizeCanvasText(ctx, lang === "zh" ? c.zh : c.en, labelW - 16), L, cy);

        ctx.fillStyle = pal.barTrack;
        drawRoundedRect(ctx, trackX, cy - 16, trackW, 16, 8);
        ctx.fill();

        const fw = Math.max(16, Math.round((c.pct / maxPct) * trackW));
        ctx.fillStyle = i === 0 ? pal.ink : i === 1 ? pal.ink2 : pal.barMuted;
        drawRoundedRect(ctx, trackX, cy - 16, fw, 16, 8);
        ctx.fill();

        ctx.textAlign = "right";
        ctx.fillStyle = i === 0 ? pal.ink : pal.muted;
        ctx.font = `700 21px ${MONO}`;
        ctx.fillText(`${c.pct}%`, R, cy);
        cy += 48;
      }
    }

    if (profile.drift) {
      const driftStr =
        lang === "zh"
          ? profile.drift.fromZh
            ? `↗ 兴趣漂移：前期偏爱「${profile.drift.fromZh}」→ 近期转向「${profile.drift.toZh}」(+${profile.drift.deltaPct}%)`
            : `↗ 兴趣漂移：近期「${profile.drift.toZh}」占比显著提升 (+${profile.drift.deltaPct}%)`
          : profile.drift.fromEn
            ? `↗ Interest drift: ${profile.drift.fromEn} → ${profile.drift.toEn} (+${profile.drift.deltaPct}%)`
            : `↗ Interest drift: ${profile.drift.toEn} rose sharply (+${profile.drift.deltaPct}%)`;
      ctx.textAlign = "left";
      ctx.fillStyle = pal.ink;
      ctx.font = `600 21px ${SANS}`;
      ctx.fillText(ellipsizeCanvasText(ctx, driftStr, CW), L, 916);
    }

    drawDashedRule(ctx, L, R, 944, pal.rule);

    // 5. Keywords (excluding user-toggled words) + Creators (privacy mode) + Milestones (y = 974..1204)
    ctx.textAlign = "left";
    ctx.fillStyle = pal.muted;
    ctx.font = `600 18px ${MONO}`;
    ctx.fillText(lang === "zh" ? "WORD IMPRINTS · 个人词印" : "WORD IMPRINTS · TOP KEYWORDS", L, 982);

    const activeKws = (profile.keywords || []).filter((k) => !excluded.has(k.key)).slice(0, 8);
    let kx = L;
    let ky = 1004;
    const pillH = 42;
    let kwRows = 1;
    if (activeKws.length === 0) {
      ctx.fillStyle = pal.muted;
      ctx.font = `500 20px ${SANS}`;
      ctx.fillText(lang === "zh" ? "（未展示关键词）" : "(No keywords selected)", L, ky + 28);
    } else {
      ctx.font = `600 21px ${SANS}`;
      for (let i = 0; i < activeKws.length; i++) {
        const label = activeKws[i].label;
        const tw = ctx.measureText(label).width;
        const pw = Math.min(CW, Math.ceil(tw) + 34);
        if (kx + pw > R) {
          if (kwRows >= 2) break;
          kx = L;
          ky += pillH + 12;
          kwRows++;
        }
        ctx.fillStyle = pal.pillBg;
        ctx.strokeStyle = pal.pillBorder;
        ctx.lineWidth = 1.5;
        drawRoundedRect(ctx, kx, ky, pw, pillH, 21);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = pal.ink;
        ctx.textAlign = "center";
        ctx.fillText(label, kx + pw / 2, ky + 28);
        kx += pw + 12;
      }
    }

    // Creators & Milestones compact receipt footer rows
    let ly = 1138;
    ctx.textAlign = "left";
    if (creatorMode !== "hidden" && profile.topCreators && profile.topCreators.length > 0) {
      const handles = profile.topCreators
        .slice(0, 4)
        .map((c) => formatHandleByMode(c.username, creatorMode))
        .filter(Boolean)
        .join("  ·  ");
      ctx.fillStyle = pal.muted;
      ctx.font = `600 18px ${MONO}`;
      const prefix = lang === "zh" ? "常赞创作者  " : "TOP CREATORS  ";
      ctx.fillText(prefix, L, ly);
      const pw = ctx.measureText(prefix).width;
      ctx.fillStyle = pal.ink2;
      ctx.font = `600 20px ${MONO}`;
      ctx.fillText(ellipsizeCanvasText(ctx, handles, CW - pw), L + pw, ly);
      ly += 38;
    }

    const msParts = [];
    if (profile.milestones.burstDay) {
      msParts.push(
        lang === "zh"
          ? `峰值日 ${profile.milestones.burstDay.day} (${profile.milestones.burstDay.count}条)`
          : `Peak ${profile.milestones.burstDay.day} (${profile.milestones.burstDay.count})`
      );
    }
    if (profile.milestones.longestGapDays > 0) {
      msParts.push(
        lang === "zh"
          ? `最长沉默 ${profile.milestones.longestGapDays} 天`
          : `Max break ${profile.milestones.longestGapDays}d`
      );
    }
    msParts.push(lang === "zh" ? profile.milestones.formatPref.zh : profile.milestones.formatPref.en);

    ctx.fillStyle = pal.muted;
    ctx.font = `500 20px ${SANS}`;
    ctx.fillText(ellipsizeCanvasText(ctx, msParts.join("   ·   "), CW), L, ly);

    drawDashedRule(ctx, L, R, 1214, pal.rule);

    // 6. Receipt Geometric Barcode & Offline Watermark (y = 1236..1304)
    let seed = (profile.totalPosts * 2654435761 + profile.savedCount * 31 + profile.likedCount * 17) >>> 0;
    let bx = L;
    const barEnd = L + 220;
    ctx.fillStyle = pal.ink;
    while (bx < barEnd) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const bw = 2 + (seed % 5);
      const sp = 3 + ((seed >>> 4) % 4);
      if (bx + bw <= barEnd) {
        ctx.fillRect(bx, 1236, bw, 44);
      }
      bx += bw + sp;
    }

    ctx.textAlign = "right";
    ctx.fillStyle = pal.ink;
    ctx.font = `700 20px ${SANS}`;
    ctx.fillText(lang === "zh" ? "Threads 记忆 · 100% 本地离线生成" : "Threads Memory · 100% Local Offline", R, 1258);
    ctx.fillStyle = pal.muted;
    ctx.font = `500 17px ${MONO}`;
    ctx.fillText("NO UPLOAD · ZERO POST TEXT EXPOSED", R, 1284);
  }

  const api = {
    MAX_PROMPT_CHARS,
    maskHandle,
    formatHandleByMode,
    sanitizeSnippet,
    extractTopKeywords,
    computePersonaProfile,
    pickStratifiedSnippets,
    buildAiRoastPrompt,
    renderReceiptCanvas,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.ThreadsPersona = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
