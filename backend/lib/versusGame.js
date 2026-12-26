// The rules of a Versus game, with no sockets, timers or database.
// sockets/versus.js turns events into calls here and sends out the result.

// Range of seconds per question the host can pick in timed mode (whole seconds).
const MIN_SECONDS = 5;
const MAX_SECONDS = 60;

/**
 * The form answers and guesses are compared in: no case, spaces or punctuation, but
 * letters of every script are kept. NFKC makes full- and half-width forms equal.
 * Text that is only symbols ("+") is compared as it is, so it can still be answered.
 */
function normalize(s) {
  const text = String(s ?? "").normalize("NFKC").toLowerCase().trim();
  return text.replace(/[^\p{L}\p{M}\p{N}]+/gu, "") || text;
}

/**
 * Room = {
 *   code, hostId, hostUserId, folderId,
 *   settings: { mode: "first" | "timed", seconds: number },
 *     first: the first correct answer takes the point and ends the question.
 *     timed: everyone gets `seconds` to answer; every correct answer scores.
 *   started: boolean, finished: boolean,
 *   currentIndex: number,
 *   // deck holds current game's cards + normalized answers for quick checks
 *   deck: Array<{ id: string, question: string, answer: string, answerNorm: string }>,
 *   solvedBy: string[],     // socketIds that answered the current question, in order
 *   revealed: boolean,      // current answer is showing; next question is on its way
 *   deadline: number|null,  // timed mode: when the current question closes (ms)
 *   // players keyed by socketId
 *   players: Map<string, { socketId: string, username: string, score: number, userId: string }>,
 * }
 */
function createRoom({ code, hostId, hostUserId, folderId }) {
  return {
    code,
    hostId,
    hostUserId,
    folderId,
    settings: { mode: "first", seconds: 20 },
    started: false,
    finished: false,
    currentIndex: 0,
    deck: [],
    solvedBy: [],
    revealed: false,
    deadline: null,
    players: new Map(),
  };
}

/** Adds a player. Joining again with the same socket changes the name and keeps the score. */
function addPlayer(room, { socketId, username, userId }) {
  const existing = room.players.get(socketId);
  if (existing) existing.username = username;
  else room.players.set(socketId, { socketId, username, score: 0, userId });
}

/** Removes a player. If the host left, the player who joined earliest takes over. */
function removePlayer(room, socketId) {
  room.players.delete(socketId);
  if (room.hostId !== socketId) return;
  const next = room.players.values().next().value;
  if (next) room.hostId = next.socketId;
}

/** Applies the valid parts of a settings change and ignores the rest. */
function updateSettings(room, { mode, seconds }) {
  if (mode === "first" || mode === "timed") room.settings = { ...room.settings, mode };
  const s = Number(seconds);
  if (Number.isInteger(s) && s >= MIN_SECONDS && s <= MAX_SECONDS) room.settings = { ...room.settings, seconds: s };
}

/** Starts (or restarts) a game with these cards and scores at 0. Follow with openQuestion. */
function startGame(room, cards) {
  room.deck = cards.map((c) => ({
    id: String(c._id),
    question: c.question,
    answer: c.answer,
    answerNorm: normalize(c.answer),
  }));
  for (const p of room.players.values()) p.score = 0;
  room.currentIndex = 0;
  room.started = true;
  room.finished = false;
}

/** Opens the current question. Returns how long it stays open in ms, or null for no limit. */
function openQuestion(room, now = Date.now()) {
  room.solvedBy = [];
  room.revealed = false;
  const ms = room.settings.mode === "timed" ? room.settings.seconds * 1000 : null;
  room.deadline = ms === null ? null : now + ms;
  return ms;
}

/** Shows the answer. Returns false if there was no open question. */
function revealAnswer(room) {
  if (!room.started || room.revealed) return false;
  room.revealed = true;
  room.deadline = null;
  return true;
}

/** Moves to the next question, or finishes the game after the last. Returns true if there is one. */
function advance(room) {
  if (room.currentIndex < room.deck.length - 1) {
    room.currentIndex += 1;
    return true;
  }
  room.started = false;
  room.finished = true;
  return false;
}

function everyoneSolved(room) {
  return room.players.size > 0 && [...room.players.keys()].every((id) => room.solvedBy.includes(id));
}

/** Whether a player leaving means a timed question has nobody left to wait for. */
function canCloseEarly(room) {
  return room.started && !room.revealed && room.settings.mode === "timed" && everyoneSolved(room);
}

/**
 * Checks a guess and scores it if it's right. Returns { correct, endsQuestion }, or null
 * if the guess doesn't count: no open question, not a player, or already answered.
 */
function submitGuess(room, socketId, guess) {
  if (!room.started || room.revealed) return null;
  const current = room.deck[room.currentIndex];
  const player = room.players.get(socketId);
  if (!current || !player || room.solvedBy.includes(socketId)) return null;

  const g = normalize(guess);
  if (!g || g !== current.answerNorm) return { correct: false, endsQuestion: false };
  player.score += 1;
  room.solvedBy.push(socketId);
  return { correct: true, endsQuestion: room.settings.mode === "first" || everyoneSolved(room) };
}

/** What every player in the room is sent. The answer is left out until it's revealed. */
function toState(room, now = Date.now()) {
  const q = room.started ? room.deck[room.currentIndex] : null;
  return {
    code: room.code,
    hostId: room.hostId,
    folderId: room.folderId,
    settings: room.settings,
    started: room.started,
    finished: room.finished,
    currentIndex: room.currentIndex,
    totalQuestions: room.deck.length,
    solvedBy: room.solvedBy,
    // Remaining time rather than the deadline itself, so client clocks don't matter.
    remainingMs: room.deadline ? Math.max(0, room.deadline - now) : null,
    players: [...room.players.values()].map(({ socketId, username, score }) => ({ socketId, username, score })),
    currentQuestion: q ? { id: q.id, question: q.question } : null,
    answer: q && room.revealed ? q.answer : null,
  };
}

module.exports = {
  normalize, createRoom, addPlayer, removePlayer, updateSettings, startGame,
  openQuestion, revealAnswer, advance, canCloseEarly, submitGuess, toState,
};
