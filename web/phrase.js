// Only public post text is passed to this module. No storage or network access.
(function (root) {
  "use strict";
  const { toSimplifiedNorm, toTraditionalHint } =
    typeof module !== "undefined" && module.exports ? require("./han.js") : root.ThreadsHan;
  const han = /\p{Script=Han}/u;
  const separator = /[\s\u200b，。！？、；：…“”‘’「」『』,.!?;:"]/u;
  const stop = new Set(("我们 你们 他们 这个 那个 一个 事情 我的 你的 我在 真的 非常 特别 有点 就是 " +
    "什么 怎么 觉得 可以 还是 但是 已经 时候 这样 那样 不是 因为 " +
    "the and that this are with how for have from you your is of to in on it an at or as by").split(" "));

  // Keep an offset map so highlighting never changes the original spelling.
  function normalize(text) {
    const start = [], end = [];
    let key = "", offset = 0, gap = false;
    for (const original of text) {
      const part = toSimplifiedNorm(original.normalize("NFKC").toLowerCase());
      for (const c of part) {
        if (separator.test(c)) {
          gap = true;
          continue;
        }
        if (gap && key && !(han.test(key[key.length - 1]) && han.test(c))) {
          key += " ";
          start.push(offset);
          end.push(offset);
        }
        gap = false;
        key += c;
        for (let i = 0; i < c.length; i++) {
          start.push(offset);
          end.push(offset + original.length);
        }
      }
      offset += original.length;
    }
    return { key, start, end };
  }

  function termsFor(q) {
    const words = [];
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      const split = new Intl.Segmenter("zh", { granularity: "word" });
      for (const word of split.segment(q)) {
        if (word.isWordLike) words.push(word.segment);
      }
    } else {
      // Older WebViews may not have a word segmenter.
      for (const part of q.match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) || []) {
        if (han.test(part) && part.length >= 4) words.push(part.slice(0, 2), part.slice(-2));
        else words.push(part);
      }
    }
    const useful = words.filter(w => w.length >= 2 && !stop.has(w));
    // Some Chinese sentences are segmented entirely into single characters.
    if (!useful.length) {
      for (const run of q.match(/\p{Script=Han}{4,}/gu) || []) {
        useful.push(run.slice(0, 2), run.slice(-2));
      }
    }
    return [...new Set(useful)];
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
    const ranked = terms.slice().reverse().sort((a, b) => b.length - a.length);
    const extra = [];
    for (const term of ranked) {
      if (term !== key) extra.push(spell(term));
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
      score += best;
    }
    if (!score) return null;
    const merged = [];
    for (const range of ranges.sort((a, b) => a[0] - b[0])) {
      const prev = merged[merged.length - 1];
      if (prev && prev[1] >= range[0]) prev[1] = Math.max(prev[1], range[1]);
      else merged.push(range);
    }
    return { post, exact: false, score, ranges: merged };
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
    partial.sort(recent ? latest : (a, b) => b.score - a.score);
    return { full, partial };
  }

  const api = { plan, group };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PublicPhrase = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
