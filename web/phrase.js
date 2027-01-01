// Only public post text is passed to this module. No storage or network access.
(function (root) {
  "use strict";
  const { toSimplifiedNorm, toTraditionalHint } =
    typeof module !== "undefined" && module.exports ? require("./han.js") : root.ThreadsHan;
  const han = /\p{Script=Han}/u;
  const { normalize, merge } =
    typeof module !== "undefined" && module.exports ? require("./local.js") : root.LocalSearch;
  const stop = new Set(("这事 那事 也太 我们 你们 他们 这个 那个 一个 事情 我的 你的 我在 真的 非常 特别 有点 就是 " +
    "什么 怎么 觉得 可以 还是 但是 已经 时候 这样 那样 不是 因为 " +
    "the and that this are with how for have from you your is of to in on it an at or as by").split(" "));

  function termsFor(key) {
    const segmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter("zh", { granularity: "word" }) : null;
    const words = [];
    // Keep adjacent Latin product names together in mixed-language searches.
    // A Han run may contain important two-character words split into singletons.
    for (const run of key.match(/\p{Script=Han}+|[^\p{Script=Han}]+/gu) || []) {
      if (!han.test(run)) {
        const parts = run.match(/[\p{L}\p{N}]+(?:[.+#_-][\p{L}\p{N}]+)*/gu) || [];
        if (han.test(key) && parts.length > 1) words.push(parts.join(" "));
        else words.push(...parts);
        continue;
      }
      if (run.length <= 3) { words.push(run); continue; }
      if (!segmenter) {
        const chars = [...run];
        words.push(chars.slice(0, 2).join(""), chars.slice(-2).join(""));
        continue;
      }
      let singles = "";
      function flush() {
        if (singles.length > 3) {
          const chars = [...singles];
          words.push(chars.slice(0, 2).join(""), chars.slice(-2).join(""));
        } else if (singles.length >= 2) words.push(singles);
        singles = "";
      }
      for (const { segment } of segmenter.segment(run)) {
        if (segment.length === 1) {
          if (/[了的啊吗吧呀呢和与在又也太很就]/u.test(segment)) flush();
          else singles += segment;
        } else {
          flush();
          words.push(segment);
        }
      }
      flush();
    }
    return [...new Set(words.filter(w => w.length >= 2 && !stop.has(w)))];
  }

  function plan(input) {
    const q = input.trim().replace(/^[“「『"](.+)[”」』"]$/u, "$1");
    const { key } = normalize(q);
    const terms = termsFor(key);
    const long = (han.test(key) && key.length >= 4) || key.split(" ").length >= 2;
    if (!long || !terms.length) return { q, key, terms: [], extra: [] };

    // Prefer a distinctive term near the end, then a different anchor.
    // If there is just one short anchor, also try its other Chinese spelling.
    const trad = toSimplifiedNorm(q) !== q;
    const spell = term => trad ? toTraditionalHint(term) : term;
    const ranked = terms.slice().reverse().sort((a, b) =>
      Number(han.test(b)) - Number(han.test(a)) || b.length - a.length);
    // Avoid dropping either half of a mixed CJK/product query.
    const product = ranked.find(t => !han.test(t));
    if (product && han.test(ranked[0])) {
      ranked.splice(ranked.indexOf(product), 1);
      ranked.splice(1, 0, product);
    }
    const extra = [];
    for (const term of ranked) {
      if (term !== key && !extra.includes(spell(term))) extra.push(spell(term));
      if (extra.length === 2) break;
    }
    if (extra.length < 2) {
      const term = ranked[0];
      const alternate = trad ? term : toTraditionalHint(term);
      if (alternate !== spell(term)) extra.push(alternate);
    }
    return { q, key, terms, extra: [...new Set(extra)].filter(term => term !== q) };
  }

  // For Latin terms, don't count e.g. "art" inside "party".
  function wordMatch(text, term, pos) {
    const word = /[\p{Script=Latin}\d]/u;
    return !(word.test(term[0]) && pos > 0 && word.test(text[pos - 1])) &&
      !(word.test(term[term.length - 1]) && pos + term.length < text.length &&
        word.test(text[pos + term.length]));
  }

  function match(post, spec) {
    const { key: body, start, end } = normalize(post.text);
    const { key: phrase, terms } = spec;
    const ranges = [];
    let score = 0;
    let covered = 0, hanCount = 0;
    // Check the whole phrase before testing any individual keyword.
    for (const term of [phrase, ...terms]) {
      if (!term) continue;
      let best = 0;
      for (let i = body.indexOf(term); i !== -1; i = body.indexOf(term, i + term.length)) {
        if (!wordMatch(body, term, i)) continue;
        let from = i, to = i + term.length;
        if (term === phrase) {
          return { post, exact: true, score: 0, ranges: [[start[from], end[to - 1]]] };
        }
        // Expand a keyword into its longest adjacent matching phrase fragment.
        const j = phrase.indexOf(term);
        if (j >= 0) {
          while (from > 0 && j > i - from && body[from - 1] === phrase[j - (i - from) - 1]) from--;
          while (to < body.length && body[to] === phrase[j + to - i]) to++;
        }
        best = Math.max(best, to - from);
        ranges.push([start[from], end[to - 1]]);
      }
      if (best) {
        covered++;
        // A short Chinese qualifier such as 闪退 often carries the intent.
        if (han.test(term)) hanCount++;
        score += best;
      }
    }
    if (!score) return null;
    return { post, exact: false, covered, hanCount, score, ranges: merge(ranges) };
  }

  function group(candidates, spec, recent) {
    const full = [], partial = [], seen = new Set();
    for (const post of candidates) {
      if (seen.has(post.code)) continue;
      const hit = match(post, spec);
      if (spec.terms.length && !hit) continue;
      seen.add(post.code);
      // Preserve the original feed for a short query (including media-only posts).
      if (!spec.terms.length || hit.exact) full.push(hit || { post, ranges: [] });
      else partial.push(hit);
    }
    const latest = (a, b) => b.post.time.localeCompare(a.post.time);
    if (recent) full.sort(latest);
    partial.sort(recent ? latest : (a, b) =>
      b.covered - a.covered || b.hanCount - a.hanCount || b.score - a.score);
    return { full, partial };
  }

  const api = { plan, group };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PublicPhrase = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
