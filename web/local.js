// Shared in-memory filtering. This module never reads a post store or sends queries.
(function (root) {
  "use strict";
  const { toSimplifiedNorm } =
    typeof module !== "undefined" && module.exports ? require("./han.js") : root.ThreadsHan;
  const han = /\p{Script=Han}/u;
  const divider = /[\s\u200b,!?;:、。…“”‘’「」『』"]/u;
  const fold = text => toSimplifiedNorm(text.normalize("NFKC").toLowerCase());

  // Ignore layout and common punctuation adjacent to Han. Keep Latin word
  // boundaries, identifiers, hyphens, hashtags, and version numbers intact.
  function normalize(text) {
    let key = "", offset = 0, gap = false, previousHan = false;
    const start = [], end = [];
    for (const original of text) {
      for (const c of fold(original)) {
        if (divider.test(c)) { gap = true; continue; }
        if (gap && key && !previousHan && !han.test(c)) {
          key += " ";
          start.push(offset);
          end.push(offset);
        }
        gap = false;
        previousHan = han.test(c);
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

  // Bulk indexing does not allocate a character map for each archived post.
  function keyOf(text) {
    return fold(text).replace(/[\s\u200b,!?;:、。…“”‘’「」『』"]+/gu, " ")
      .trim().replace(/(\p{Script=Han}) | (?=\p{Script=Han})/gu, "$1");
  }

  function parse(query) {
    const terms = [];
    const q = query.normalize("NFKC").replace(/[“”「」『』]/gu, '"');
    for (const m of q.matchAll(/(-?)@?(?:"([^"]*)"?|([^"\s]+))/gu)) {
      const key = keyOf(m[2] ?? m[3]);
      if (key) terms.push({ key, exclude: !!m[1], author: m[0].startsWith(m[1] + "@") });
    }
    return terms;
  }

  function index(text, author = "", code = "") {
    return { text: keyOf(text), author: keyOf(author), code: keyOf(code) };
  }

  function matches(row, terms) {
    return terms.every(t => {
      const found = row.author.includes(t.key) ||
        (!t.author && (row.text.includes(t.key) || row.code.includes(t.key)));
      return found !== t.exclude;
    });
  }

  function merge(ranges) {
    const result = [];
    for (const range of ranges.sort((a,b) => a[0] - b[0])) {
      const prev = result[result.length - 1];
      if (prev && prev[1] >= range[0]) prev[1] = Math.max(prev[1], range[1]);
      else result.push(range);
    }
    return result;
  }

  function ranges(text, terms, author = false) {
    if (!terms.length) return [];
    const { key, start, end } = normalize(text);
    const hits = [];
    for (const t of terms) {
      if (t.exclude || (t.author && !author)) continue;
      for (let i = key.indexOf(t.key); i !== -1; i = key.indexOf(t.key, i + t.key.length)) {
        hits.push([start[i], end[i + t.key.length - 1]]);
      }
    }
    return merge(hits);
  }

  const api = { normalize, keyOf, parse, index, matches, ranges, merge };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LocalSearch = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
