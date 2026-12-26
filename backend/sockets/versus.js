// Versus over Socket.IO: rooms, permissions and timers. The game rules are in lib/versusGame.js.
const Flashcard = require("../models/Flashcard");
const Folder = require("../models/Folder");
const game = require("../lib/versusGame");

// How long the answer stays on screen before the next question.
const REVEAL_MS = 2500;

const rooms = new Map(); // code -> Room (see lib/versusGame.js)
const timers = new Map(); // code -> pending timeout for the deadline or the next question

function createCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // skip confusing chars if desired
  let s = "";
  for (let i = 0; i < 6; i++) s += letters[Math.floor(Math.random() * letters.length)];
  return s;
}

const findRoom = (code) => rooms.get(String(code || "").toUpperCase());

function broadcastState(io, room) {
  io.to(room.code).emit("roomState", game.toState(room));
}

function clearTimer(room) {
  clearTimeout(timers.get(room.code));
  timers.delete(room.code);
}

function setTimer(room, run, ms) {
  clearTimer(room);
  timers.set(room.code, setTimeout(run, ms));
}

function closeRoom(room) {
  clearTimer(room);
  rooms.delete(room.code);
}

function startQuestion(io, room) {
  clearTimer(room);
  const ms = game.openQuestion(room);
  if (ms !== null) setTimer(room, () => endQuestion(io, room), ms);
  broadcastState(io, room);
}

// Shows everyone the answer, then moves on by itself.
function endQuestion(io, room) {
  if (!game.revealAnswer(room)) return;
  broadcastState(io, room);
  setTimer(room, () => nextOrFinish(io, room), REVEAL_MS);
}

function nextOrFinish(io, room) {
  clearTimer(room);
  if (game.advance(room)) startQuestion(io, room);
  else broadcastState(io, room);
}

module.exports = function attachVersus(io) {
  io.on("connection", (socket) => {
    socket.on("createRoom", async ({ folderId, username }, check) => {
      try {
        if (!socket.data?.userId) throw new Error("Unauthorized");
        if (!folderId) throw new Error("folderId required");
        const folder = await Folder.findOne({ _id: folderId, user: socket.data.userId }).lean();
        if (!folder) throw new Error("Folder not found or unauthorized");

        const code = createCode();
        const room = game.createRoom({ code, hostId: socket.id, hostUserId: socket.data.userId, folderId });
        rooms.set(code, room);
        socket.join(code);
        game.addPlayer(room, {
          socketId: socket.id,
          username: (username && String(username).trim()) || "Host",
          userId: socket.data.userId,
        });

        broadcastState(io, room);
        check?.({ ok: true, code });
      } catch (e) {
        check?.({ ok: false, error: e.message || "createRoom failed" });
      }
    });

    // Join an existing room and receive the latest state
    socket.on("joinRoom", ({ code, username }) => {
      const room = findRoom(code);
      if (!room) {
        socket.emit("error", { message: "Room not found" });
        return;
      }
      socket.join(room.code);

      if (room.hostUserId && socket.data?.userId && String(socket.data.userId) === String(room.hostUserId)) {
        room.hostId = socket.id;
      }
      if (username) {
        game.addPlayer(room, {
          socketId: socket.id,
          username: String(username).trim() || "Player",
          userId: socket.data?.userId,
        });
      }
      broadcastState(io, room);
    });

    // Host picks the game mode in the lobby
    socket.on("updateSettings", ({ code, mode, seconds }) => {
      const room = findRoom(code);
      if (!room || room.hostId !== socket.id || room.started) return;
      game.updateSettings(room, { mode, seconds });
      broadcastState(io, room);
    });

    // Host starts (or restarts) the game; lock a deck order and broadcast index 0
    socket.on("startGame", async ({ code }) => {
      const room = findRoom(code);
      if (!room || room.hostId !== socket.id || room.started) return;

      try {
        const hostPlayer = room.players.get(room.hostId);
        if (!hostPlayer) {
          socket.emit("error", { message: "Host not found" });
          return;
        }

        // Fetch cards from the host's folder
        const cards = await Flashcard
          .find({ folder: room.folderId, user: hostPlayer.userId })
          .select("_id question answer")
          .lean();

        if (!cards.length) {
          socket.emit("error", { message: "This folder has no cards to play." });
          return;
        }

        game.startGame(room, cards);
        startQuestion(io, room);
      } catch (err) {
        console.error("startGame error:", err.message);
        socket.emit("error", { message: "Server error during startGame" });
      }
    });

    // Client sends a guess; server validates and, if correct, awards a point once per question
    socket.on("submitGuess", ({ code, guess }) => {
      const room = findRoom(code);
      const result = room && game.submitGuess(room, socket.id, guess);
      if (!result) return;
      socket.emit("guessResult", { correct: result.correct });
      if (result.endsQuestion) endQuestion(io, room);
      else if (result.correct) broadcastState(io, room);
    });

    // Host skips: show the answer now (then it moves on), or move on now if it's already showing
    socket.on("nextQuestion", ({ code }) => {
      const room = findRoom(code);
      if (!room || !room.started || room.hostId !== socket.id) return;
      if (room.revealed) nextOrFinish(io, room);
      else endQuestion(io, room);
    });

    socket.on("exitGame", ({ code }) => {
      const room = findRoom(code);
      if (!room || room.hostId !== socket.id) return;

      closeRoom(room);
      io.to(room.code).emit("roomClosed");
      io.socketsLeave(room.code); // disconnect all from room
    });

    socket.on("disconnect", () => {
      for (const room of rooms.values()) {
        if (!room.players.has(socket.id)) continue;
        const wasHost = room.hostId === socket.id;
        game.removePlayer(room, socket.id);
        if (wasHost && room.players.size === 0) {
          closeRoom(room);
          continue;
        }
        // In timed mode the question can close early once everyone left has answered
        if (game.canCloseEarly(room)) endQuestion(io, room);
        else broadcastState(io, room);
      }
    });
  });
};
