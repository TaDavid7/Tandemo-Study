const test = require("node:test");
const assert = require("node:assert/strict");
const game = require("../lib/versusGame");

const CARDS = [
  { _id: 1, question: "to eat", answer: "たべる" },
  { _id: 2, question: "Capital of France?", answer: "Paris" },
];

function newGame({ mode = "first", cards = CARDS } = {}) {
  const room = game.createRoom({ code: "ABCDEF", hostId: "a", hostUserId: "u1", folderId: "f1" });
  game.addPlayer(room, { socketId: "a", username: "Ann", userId: "u1" });
  game.addPlayer(room, { socketId: "b", username: "Ben", userId: "u2" });
  game.updateSettings(room, { mode });
  game.startGame(room, cards);
  game.openQuestion(room, 0);
  return room;
}

test("normalize ignores case, spaces and punctuation", () => {
  assert.equal(game.normalize("  New-York, NY! "), "newyorkny");
});

test("normalize keeps Japanese and accented letters", () => {
  assert.equal(game.normalize("たべる。"), "たべる");
  assert.equal(game.normalize("ショウ / け(す)"), "ショウけす");
  assert.notEqual(game.normalize("か"), game.normalize("が"));
  assert.equal(game.normalize("Café"), "café");
});

test("normalize treats full-width, half-width and decomposed text as the same", () => {
  assert.equal(game.normalize("ＡＢＣ１"), "abc1");
  assert.equal(game.normalize("ｶﾞ"), "ガ");
  assert.equal(game.normalize("cafe\u0301"), "café");
});

test("normalize keeps an answer that is only symbols, and empties blank text", () => {
  assert.equal(game.normalize(" + "), "+");
  assert.equal(game.normalize("  "), "");
  assert.equal(game.normalize(undefined), "");
});

test("first mode: a correct Japanese answer scores and ends the question", () => {
  const room = newGame();
  assert.deepEqual(game.submitGuess(room, "b", "のむ"), { correct: false, endsQuestion: false });
  assert.deepEqual(game.submitGuess(room, "b", "たべる"), { correct: true, endsQuestion: true });
  assert.equal(room.players.get("b").score, 1);
  assert.equal(room.players.get("a").score, 0);
});

test("timed mode: the question ends once everyone has answered, and each scores once", () => {
  const room = newGame({ mode: "timed" });
  assert.deepEqual(game.submitGuess(room, "a", "たべる"), { correct: true, endsQuestion: false });
  assert.equal(game.submitGuess(room, "a", "たべる"), null);
  assert.deepEqual(game.submitGuess(room, "b", "たべる"), { correct: true, endsQuestion: true });
  assert.deepEqual([...room.players.values()].map((p) => p.score), [1, 1]);
});

test("guesses don't count after the reveal or from someone outside the room", () => {
  const room = newGame();
  assert.equal(game.submitGuess(room, "stranger", "たべる"), null);
  assert.equal(game.revealAnswer(room), true);
  assert.equal(game.revealAnswer(room), false);
  assert.equal(game.submitGuess(room, "a", "たべる"), null);
});

test("the answer is only sent once it's revealed", () => {
  const room = newGame();
  assert.equal(game.toState(room).answer, null);
  assert.ok(!JSON.stringify(game.toState(room)).includes("たべる"));
  game.revealAnswer(room);
  assert.equal(game.toState(room).answer, "たべる");
});

test("timed mode counts down; first mode has no limit", () => {
  const timed = newGame({ mode: "timed" });
  assert.equal(game.openQuestion(timed, 1000), 20_000);
  assert.equal(game.toState(timed, 6000).remainingMs, 15_000);
  assert.equal(game.toState(timed, 99_000).remainingMs, 0);
  assert.equal(game.openQuestion(newGame()), null);
});

test("the game finishes after the last question, and restarting resets it", () => {
  const room = newGame();
  game.submitGuess(room, "a", "たべる");
  assert.equal(game.advance(room), true);
  game.openQuestion(room);
  assert.deepEqual(room.solvedBy, []);
  assert.equal(game.advance(room), false);
  assert.equal(room.finished, true);
  assert.equal(game.toState(room).currentQuestion, null);

  game.startGame(room, CARDS);
  assert.equal(room.currentIndex, 0);
  assert.equal(room.finished, false);
  assert.equal(room.players.get("a").score, 0);
});

test("settings outside the allowed values are ignored", () => {
  const room = game.createRoom({ code: "ABCDEF", hostId: "a" });
  for (const seconds of [4, 61, 10.5, "abc", undefined]) game.updateSettings(room, { mode: "other", seconds });
  assert.deepEqual(room.settings, { mode: "first", seconds: 20 });
  game.updateSettings(room, { mode: "timed", seconds: 60 });
  assert.deepEqual(room.settings, { mode: "timed", seconds: 60 });
});

test("joining again keeps the score", () => {
  const room = newGame();
  game.submitGuess(room, "a", "たべる");
  game.addPlayer(room, { socketId: "a", username: "Annie", userId: "u1" });
  assert.equal(room.players.get("a").score, 1);
  assert.equal(room.players.get("a").username, "Annie");
});

test("when the host leaves, the next player takes over", () => {
  const room = newGame();
  game.removePlayer(room, "a");
  assert.equal(room.hostId, "b");
});

test("a timed question can close early when the only player still answering leaves", () => {
  const room = newGame({ mode: "timed" });
  game.submitGuess(room, "a", "たべる");
  assert.equal(game.canCloseEarly(room), false);
  game.removePlayer(room, "b");
  assert.equal(game.canCloseEarly(room), true);
});
