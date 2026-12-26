const express = require("express");
const mongoose = require("mongoose");
const multer = require("multer");
const pdfParse = require("pdf-parse");
const Flashcard = require("../models/Flashcard");
const Folder = require("../models/Folder");
const UsageLog = require("../models/UsageLog");
const Media = require("../models/Media");
const auth = require("../middleware/auth");
const { generateFlashcardsFromTextWithAI } = require("../lib/ai");
const { deleteUnusedMedia, mediaIdsOf } = require("../lib/media");
const { questionLines, audioForQuestion } = require("../lib/cardLines");
const { fillCardAudio, liveMediaIds, describeError } = require("../lib/cardAudio");
const { TtsError } = require("../lib/tts");

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const { getTodayDateOnly } = require("../lib/usage");

// Same limit as the card dialog (frontend/src/components/decks/CardDialog.tsx).
const MAX_CHARS = 500;
const tooLong = (...texts) => texts.some((s) => typeof s === "string" && s.length > MAX_CHARS);

router.get("/", auth, async (req, res) => {
  try {
    const q = { user: req.user._id };
    if (req.query.folderId) q.folder = req.query.folderId;
    const cards = await Flashcard.find(q).sort({ _id: 1 }).lean();
    res.json(cards);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post("/", auth, async (req, res) => {
  try {
    const { question, answer, folder } = req.body || {};
    if (!question || !answer || !folder) {
      return res.status(400).json({ error: "question, answer, folder required" });
    }
    if (tooLong(question, answer)) {
      return res.status(400).json({ error: `Keep the question and answer to ${MAX_CHARS} characters each.` });
    }
    const card = await Flashcard.create({ question, answer, folder, user: req.user._id });
    res.status(201).json(card);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Folder import (see folderDetails.md). The browser sends the cards a few at a time;
// these match IMPORT_BATCH_SIZE and MAX_IMPORT_CARDS in frontend/src/lib/folderFile.ts.
const IMPORT_BATCH_SIZE = 25;
const MAX_IMPORT_CARDS = 500;
// Clips one imported card can carry. Same as MAX_AUDIO_PER_CARD in folderFile.ts.
const MAX_AUDIO_PER_CARD = 20;

/**
 * Checks a card's optional "audio" list from an import: [{ text, media }], each text a
 * line of the question and each media an id. Returns an error message, or null.
 */
function audioProblem(question, audio) {
  if (audio === undefined) return null;
  if (!Array.isArray(audio)) return '"audio" must be a list.';
  if (audio.length > MAX_AUDIO_PER_CARD) return `at most ${MAX_AUDIO_PER_CARD} audio clips per card.`;
  const lines = questionLines(question);
  for (const a of audio) {
    if (typeof a?.text !== "string" || !lines.includes(a.text.trim())) return "each audio clip's text must be a line of the question.";
    if (!mongoose.isValidObjectId(a?.media)) return "each audio clip needs a media id.";
  }
  return null;
}

router.post("/batch", auth, async (req, res) => {
  try {
    const { folderId, cards } = req.body || {};
    if (!folderId) return res.status(400).json({ error: "folderId is required" });
    if (!Array.isArray(cards) || cards.length === 0) {
      return res.status(400).json({ error: "cards must be a non-empty list" });
    }
    if (cards.length > IMPORT_BATCH_SIZE) {
      return res.status(400).json({ error: `Send at most ${IMPORT_BATCH_SIZE} cards per request.` });
    }
    const bad = cards.findIndex(
      (c) =>
        typeof c?.question !== "string" || !c.question.trim() ||
        typeof c?.answer !== "string" || !c.answer.trim() ||
        tooLong(c.question, c.answer)
    );
    if (bad !== -1) {
      return res.status(400).json({
        error: `Card ${bad + 1} needs a question and an answer of up to ${MAX_CHARS} characters each.`,
      });
    }
    for (let i = 0; i < cards.length; i++) {
      const problem = audioProblem(cards[i].question, cards[i].audio);
      if (problem) return res.status(400).json({ error: `Card ${i + 1}: ${problem}` });
    }
    // Every clip must be one this user made or uploaded (POST /api/media).
    const mediaIds = mediaIdsOf(cards);
    if (mediaIds.length) {
      const owned = await Media.countDocuments({ _id: { $in: mediaIds }, owners: req.user._id });
      if (owned !== mediaIds.length) {
        return res.status(400).json({ error: "Some audio clips weren't found. Upload them with POST /api/media first." });
      }
    }

    const folder = await Folder.findOne({ _id: folderId, user: req.user._id });
    if (!folder) return res.status(404).json({ error: "Folder not found" });

    const existing = await Flashcard.countDocuments({ folder: folder._id, user: req.user._id });
    if (existing + cards.length > MAX_IMPORT_CARDS) {
      return res.status(400).json({ error: `This folder has ${existing} cards. Adding ${cards.length} more would go over the ${MAX_IMPORT_CARDS}-card import limit.` });
    }

    const created = await Flashcard.insertMany(
      cards.map((c) => {
        const question = c.question.trim();
        const audio = (c.audio || []).map((a) => ({ text: a.text.trim(), media: a.media }));
        return {
          question,
          answer: c.answer.trim(),
          audio: audioForQuestion(question, audio),
          folder: folder._id,
          user: req.user._id,
        };
      })
    );
    res.status(201).json({ createdCount: created.length });
  } catch (e) {
    if (e.name === "CastError") return res.status(404).json({ error: "Folder not found" });
    res.status(500).json({ error: e.message });
  }
});

router.patch("/:id", auth, async (req, res) => {
  try {
    const { question, answer, folder } = req.body || {};
    if (tooLong(question, answer)) {
      return res.status(400).json({ error: `Keep the question and answer to ${MAX_CHARS} characters each.` });
    }
    const before = await Flashcard.findOne({ _id: req.params.id, user: req.user._id }).lean();
    if (!before) return res.status(404).json({ error: "not found" });
    // A changed question keeps only the clips for lines it still has.
    const audio = question ? audioForQuestion(question.trim(), before.audio) : undefined;
    const card = await Flashcard.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      {
        ...(question && { question }),
        ...(answer && { answer }),
        ...(folder && { folder }),
        ...(audio && { audio }),
      },
      { new: true }
    );
    if (!card) return res.status(404).json({ error: "not found" });
    if (audio && audio.length < (before.audio || []).length) await deleteUnusedMedia(mediaIdsOf([before]));
    res.json(card);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.delete("/:id", auth, async (req, res) => {
  try {
    const del = await Flashcard.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!del) return res.status(404).json({ error: "not found" });
    await deleteUnusedMedia(mediaIdsOf([del]));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/flashcards/:id/audio — make the missing clips for one card (lib/cardAudio.js).
// Returns the card with its audio, and how many clips were made and reused.
router.post("/:id/audio", auth, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: "not found" });
    const card = await Flashcard.findOne({ _id: req.params.id, user: req.user._id }).lean();
    if (!card) return res.status(404).json({ error: "not found" });
    const r = await fillCardAudio(card, req.user._id, await liveMediaIds([card]));
    const updated = await Flashcard.findById(card._id).lean();
    if (r.error) {
      const { message } = describeError(r.error);
      const status = r.error instanceof TtsError ? r.error.status : 500;
      return res.status(status).json({ error: message, made: r.made, reused: r.reused, card: updated });
    }
    res.json({ made: r.made, reused: r.reused, card: updated });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post("/import/pdf", auth, upload.single("file"), async (req, res) => {
  try {
    const today = getTodayDateOnly();
    const log = await UsageLog.findOne({ userId: req.user._id, date: today });
    if (log && log.count >= 5) {
      return res.status(429).json({ error: "Daily PDF import limit reached (5 per day)." });
    }
    const { folderId } = req.body;
    if (!folderId) return res.status(400).json({ error: "folderId is required" });
    if (!req.file) return res.status(400).json({ error: "PDF file is required" });

    const folder = await Folder.findOne({ _id: folderId, user: req.user._id });
    if (!folder) return res.status(404).json({ error: "Folder not found" });

    const pdfData = await pdfParse(req.file.buffer);
    if (!pdfData.text?.trim()) {
      return res.status(400).json({ error: "Please try importing a pdf where you can select/copy text" });
    }

    const cards = await generateFlashcardsFromTextWithAI(pdfData.text);
    await UsageLog.updateOne(
      { userId: req.user._id, date: today },
      { $inc: { count: 1 } },
      { upsert: true }
    );

    if (cards.length === 0) {
      return res.status(500).json({ error: "No flashcards generated from PDF" });
    }

    const created = await Flashcard.insertMany(
      cards.map((c) => ({ question: c.question, answer: c.answer, folder: folder._id, user: req.user._id }))
    );
    return res.json({ createdCount: created.length, cards: created });
  } catch (err) {
    console.error("PDF import error:", err);
    return res.status(500).json({ error: "Server error: " + err.message });
  }
});

module.exports = router;
