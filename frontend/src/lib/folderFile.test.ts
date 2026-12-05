// Run with `npm test` (node --test; Node runs the TypeScript directly).
import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_AUDIO_PER_CARD, buildFolderFile, exportFileName, isSafeMediaName, parseFolderFile, referencedMediaFiles,
} from "./folderFile.ts";

const ok = (r: ReturnType<typeof parseFolderFile>) => {
  if (!r.ok) assert.fail(`expected ok, got: ${r.errors.join(" / ")}`);
  return r;
};
const errorsOf = (r: ReturnType<typeof parseFolderFile>) => {
  if (r.ok) assert.fail("expected errors");
  return r.errors.join(" / ");
};

const H = "a".repeat(64);
const v2 = (cards: unknown[]) => JSON.stringify({ format: "nandemo-folder", version: 2, name: "Kanji", cards });

test("version 1 files read exactly as before", () => {
  const r = ok(parseFolderFile(JSON.stringify({
    format: "nandemo-folder", version: 1, name: " N5 verbs ",
    cards: [{ question: " 食べる ", answer: "to eat\n", extra: 1 }, { question: "飲む", answer: "to drink" }],
  }), "x.json"));
  assert.equal(r.name, "N5 verbs");
  assert.deepEqual(r.cards, [{ question: "食べる", answer: "to eat" }, { question: "飲む", answer: "to drink" }]);
  // The smallest file still imports, named after the file.
  assert.deepEqual(ok(parseFolderFile('{"cards":[{"question":"2 + 2","answer":"4"}]}', "Maths.json")).name, "Maths");
});

test("old error messages are unchanged", () => {
  assert.match(errorsOf(parseFolderFile("nope", "x.json")), /not valid JSON/);
  assert.match(errorsOf(parseFolderFile('{"cards":[]}', "x.json")), /no cards/);
  assert.match(errorsOf(parseFolderFile('{"version":3,"cards":[{"question":"q","answer":"a"}]}', "x.json")), /version 1 and 2.*version 3/);
  assert.match(errorsOf(parseFolderFile('{"cards":[{"question":"q"}]}', "x.json")), /Card 1: "answer" is missing/);
});

test("a version 2 .json without audio is fine; with audio it needs a zip", () => {
  ok(parseFolderFile(v2([{ question: "q", answer: "a" }]), "x.json"));
  ok(parseFolderFile(v2([{ question: "q", answer: "a", audio: [] }]), "x.json"));
  assert.match(
    errorsOf(parseFolderFile(v2([{ question: "消\n消しゴム", answer: "a", audio: [{ text: "消しゴム", file: `${H}.mp3` }] }]), "x.json")),
    /Card 1: has audio, which needs a .tandemo.zip/
  );
});

test("zip cards keep their clips", () => {
  const r = ok(parseFolderFile(
    v2([
      { question: "消\n消しゴム\n消防車", answer: "けす", audio: [{ text: "消しゴム", file: `${H}.mp3` }, { text: " 消防車 ", file: "b.ogg" }] },
      { question: "火", answer: "ひ" },
    ]),
    "Kanji.tandemo.zip",
    new Set([`${H}.mp3`, "b.ogg", "unused.mp3"])
  ));
  assert.deepEqual(r.cards[0].audio, [{ text: "消しゴム", file: `${H}.mp3` }, { text: "消防車", file: "b.ogg" }]);
  assert.equal(r.cards[1].audio, undefined);
  assert.deepEqual(referencedMediaFiles(r.cards), [`${H}.mp3`, "b.ogg"]);
});

test("every clip must exist, match a line, and have a safe name", () => {
  const media = new Set([`${H}.mp3`]);
  const card = (audio: unknown) => v2([{ question: "消\n消しゴム", answer: "a", audio }]);
  assert.match(errorsOf(parseFolderFile(card([{ text: "消しゴム", file: "missing.mp3" }]), "x.zip", media)), /media\/missing\.mp3 isn't in the zip/);
  assert.match(errorsOf(parseFolderFile(card([{ text: "消防車", file: `${H}.mp3` }]), "x.zip", media)), /isn't a line of the question/);
  assert.match(errorsOf(parseFolderFile(card([{ text: "消しゴム", file: "../evil.mp3" }]), "x.zip", media)), /needs a "file" name/);
  assert.match(errorsOf(parseFolderFile(card([{ text: "消しゴム", file: "clip.exe" }]), "x.zip", media)), /needs a "file" name/);
  assert.match(errorsOf(parseFolderFile(card([{ file: `${H}.mp3` }]), "x.zip", media)), /no "text"/);
  assert.match(errorsOf(parseFolderFile(card("消しゴム"), "x.zip", media)), /must be a list/);
  const many = Array.from({ length: MAX_AUDIO_PER_CARD + 1 }, () => ({ text: "消しゴム", file: `${H}.mp3` }));
  assert.match(errorsOf(parseFolderFile(card(many), "x.zip", media)), /at most 20/);
});

test("safe media names", () => {
  for (const good of [`${H}.mp3`, "a.OGG", "x-1.m4a", "y.wav"]) assert.ok(isSafeMediaName(good), good);
  for (const bad of ["", ".mp3", "a/b.mp3", "a\\b.mp3", "c:x.mp3", "x.mp4", "x"]) assert.ok(!isSafeMediaName(bad), bad);
});

test("export writes version 1 without audio, version 2 with, and reads back", () => {
  const cards = [
    { _id: "1", folder: "f", question: "消\n消しゴム", answer: "けす", audio: [{ text: "消しゴム", media: "m1" }] },
    { _id: "2", folder: "f", question: "火", answer: "ひ" },
  ];
  const v1 = JSON.parse(buildFolderFile("Kanji", cards));
  assert.equal(v1.version, 1);
  assert.deepEqual(v1.cards[0], { question: "消\n消しゴム", answer: "けす" });

  const text = buildFolderFile("Kanji", cards, new Map([["m1", `${H}.mp3`]]));
  const file = JSON.parse(text);
  assert.equal(file.version, 2);
  assert.deepEqual(file.cards[0].audio, [{ text: "消しゴム", file: `${H}.mp3` }]);
  assert.equal(file.cards[1].audio, undefined);

  const back = ok(parseFolderFile(text, "Kanji.tandemo.zip", new Set([`${H}.mp3`])));
  assert.equal(back.name, "Kanji");
  assert.deepEqual(back.cards[0].audio, [{ text: "消しゴム", file: `${H}.mp3` }]);
});

test("export file names", () => {
  assert.equal(exportFileName("Kanji: N4"), "Kanji_ N4.json");
  assert.equal(exportFileName("Kanji: N4", true), "Kanji_ N4.tandemo.zip");
});

test("a file without a name is named after the file", () => {
  const nameFrom = (fileName: string) => ok(parseFolderFile('{"cards":[{"question":"q","answer":"a"}]}', fileName)).name;
  assert.equal(nameFrom("Kanji N4.tandemo.zip"), "Kanji N4");
  assert.equal(nameFrom("Kanji N4.nandemo.zip"), "Kanji N4"); // the older name
  assert.equal(nameFrom("Kanji.zip"), "Kanji");
  assert.equal(nameFrom("Kanji.JSON"), "Kanji");
  assert.equal(nameFrom("notes-json"), "notes-json");
});
