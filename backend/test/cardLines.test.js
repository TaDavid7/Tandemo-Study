const test = require("node:test");
const assert = require("node:assert/strict");
const { questionLines, vocabLines, missingLines, audioForQuestion } = require("../lib/cardLines");

test("skips a lone kanji on line 1 and empty lines", () => {
  assert.deepEqual(vocabLines("消\n消しゴム\n\n  消防車  \n"), ["消しゴム", "消防車"]);
  assert.deepEqual(questionLines("消\n消しゴム\n\n  消防車  \n"), ["消", "消しゴム", "消防車"]);
});

test("keeps line 1 when it's more than one character", () => {
  assert.deepEqual(vocabLines("食べる\n飲む"), ["食べる", "飲む"]);
});

test("a single character later on is still a word", () => {
  assert.deepEqual(vocabLines("消防車\n火"), ["消防車", "火"]);
});

test("counts characters, not UTF-16 units", () => {
  // 𠮟 is one character but two UTF-16 code units.
  assert.deepEqual(vocabLines("𠮟\n𠮟る"), ["𠮟る"]);
});

test("Windows line breaks and repeats", () => {
  assert.deepEqual(vocabLines("消\r\n消しゴム\r\n消しゴム"), ["消しゴム"]);
});

test("only an empty line 1 doesn't make line 2 count as the kanji", () => {
  assert.deepEqual(vocabLines("\n消\n消しゴム"), ["消", "消しゴム"]);
});

test("missing lines ignore clips that no longer exist", () => {
  const audio = [{ text: "消しゴム", media: "a" }, { text: "消防車", media: "gone" }];
  assert.deepEqual(missingLines("消\n消しゴム\n消防車\n消える", audio, new Set(["a"])), ["消防車", "消える"]);
  assert.deepEqual(missingLines("消", [], new Set()), []);
});

test("an edited question keeps only its own lines' clips, in order", () => {
  const audio = [{ text: "消防車", media: "b" }, { text: "消しゴム", media: "a" }, { text: "古い", media: "c" }];
  assert.deepEqual(audioForQuestion("消\n消しゴム\n消防車", audio), [
    { text: "消しゴム", media: "a" },
    { text: "消防車", media: "b" },
  ]);
});
