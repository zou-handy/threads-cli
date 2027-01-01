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

// A Chinese qualifier must not be lost to two larger Latin tokens.
const mixed = plan("Claude Code 闪退");
assert.deepEqual(mixed.extra, ["闪退", "claude code"]);
assert.ok(plan("安卓手机闪退").terms.includes("闪退"));
const mixedPosts = [
  {code:"p", text:"Claude Code 使用小技巧"},
  {code:"q", text:"别的软件闪退"},
  {code:"r", text:"我的 Claude Code 一启动就閃退"},
  {code:"s", text:"📱Ｃｌａｕｄｅ Code，閃退了"}
];
const multi = group(mixedPosts, mixed, false);
assert.deepEqual(codes(multi.full), ["s"]);
assert.deepEqual(codes(multi.partial), ["r", "q", "p"]);
assert.deepEqual(highlighted(multi.full[0]), ["Ｃｌａｕｄｅ Code，閃退"]);

const local = require("../web/local.js");
const archive = require("../web/parser.js");
const samples = [
  { code: "A1", username: "dev", text: "☕ 這事，特別離譜！手機懸浮球閃退", scopes: ["saved"] },
  { code: "B2", username: "ads", text: "这事真的特别离谱 广告 @dev", scopes: ["saved"] },
  { code: "C3", username: "tester", text: "Ｃｌａｕｄｅ Code 频繁闪退", scopes: ["threads"] }
];
const find = (q, scope = "all") => archive.searchPosts(samples, q, scope).map(p => p.code);
assert.deepEqual(find("谱"), ["A1","B2"]);
assert.deepEqual(find("離譜 -廣告"), ["A1"]);
assert.deepEqual(find("这事 离谱"), ["A1", "B2"]);
assert.deepEqual(find("「这事特别离谱」"), ["A1"]);
assert.deepEqual(find("閃退 悬浮球"), ["A1"]);
assert.deepEqual(find("闪退", "threads"), ["C3"]);
assert.deepEqual(find("@dev"), ["A1"]);
assert.deepEqual(find("離譜 -@dev"), ["B2"]);
assert.deepEqual(find('"claude code" 闪退'), ["C3"]);
assert.deepEqual(find('"claude code 闪退"'), []);
assert.deepEqual(find("-闪退"), ["B2"]);
const raw = samples[0].text;
assert.deepEqual(local.ranges(raw, local.parse("这事特别离谱 闪退 -广告"))
  .map(([a,b]) => raw.slice(a,b)), ["這事，特別離譜","閃退"]);
for (const sample of [raw, "中 文 ÉＡＢＣ", "V1.5 C++", "line\nbreak", "ＡＩ，开发", "𠀋 文📱"]) {
  assert.equal(local.keyOf(sample), local.normalize(sample).key);
}
