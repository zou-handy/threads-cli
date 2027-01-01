"use strict";
const assert = require("node:assert/strict");
const { plan, group } = require("../web/phrase.js");
const spec = plan("这事特别离谱");
const posts = [
  { code: "a", text: "比昨天还离谱", time: "2027-01-03" },
  { code: "b", text: "☕ 這事，特別離譜！", time: "2027-01-01" },
  { code: "c", text: "今天遇到特别离谱的事情", time: "2027-01-02" },
  { code: "a", text: "比昨天还离谱", time: "2027-01-03" },
  { code: "d", text: "无关内容", user: "这事特别离谱" },
  { code: "e", text: "这事特别离谱", time: "2027-01-02" },
  { code: "f", text: "" },
];
const codes = hits => hits.map(hit => hit.post.code);
const highlighted = hit => hit.ranges.map(([a,b]) => hit.post.text.slice(a,b));
assert.equal(spec.q, "这事特别离谱");
assert.equal(spec.extra[0], "离谱");
assert.ok(spec.extra.includes("離譜"));
const {full, partial} = group(posts, spec, false);
assert.deepEqual(codes(full), ["b", "e"]);
assert.deepEqual(codes(partial), ["c", "a"]);
assert.deepEqual(highlighted(full[0]), ["這事，特別離譜"]);
assert.deepEqual(highlighted(partial[0]), ["特别离谱"]);
const latest = group(posts, spec, true);
assert.deepEqual(codes(latest.full), ["e", "b"]);
assert.deepEqual(codes(latest.partial), ["a", "c"]);
assert.deepEqual(codes(group(posts, plan("特別離譜"), false).full), ["b","c","e"]);
assert.deepEqual(plan("离谱").extra, []);
assert.deepEqual(plan("咖啡").extra, []);
for (const q of ["東京旅行攻略", "a good cup of coffee", "混合 AI 编程", "“这事特别离谱”"]) {
  const {extra} = plan(q);
  assert.ok(extra.length <= 2 && !extra.includes(q));
}
const english = group([
  {code:"a", text:"AI Art and music"}, {code:"b", text:"Artful planning"},
  {code:"c", text:"art party"}, {code:"d", text:"science"}
], plan("AI art"), false);
assert.deepEqual(codes(english.full), ["a"]);
assert.deepEqual(codes(english.partial), ["c"]);
const segmenter = Intl.Segmenter;
try {
  Intl.Segmenter = undefined;
  assert.ok(plan("这事特别离谱").extra.includes("离谱"));
} finally {
  Intl.Segmenter = segmenter;
}
